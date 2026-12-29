// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB_SRC = join(WEB_ROOT, 'src');
const UI_KIT_ROOT = resolve(WEB_ROOT, '../../packages/ui-kit');
const UI_KIT_SRC = join(UI_KIT_ROOT, 'src');
const UI_KIT_PRIMITIVES_DIR = join(UI_KIT_SRC, 'primitives');
const UI_KIT_PKG = JSON.parse(readFileSync(join(UI_KIT_ROOT, 'package.json'), 'utf8')) as {
  exports: Record<string, string>;
};

const TAG_RE = /<(vintage-[a-z0-9-]+)(?=[\s/>])/g;
const VIOLET_TAG_RE = /<(violet-[a-z0-9-]+)(?=[\s/>])/g;
const VIOLET_IMPORT_RE =
  /^@lushly-dev\/violet-elements\/dist\/(?:[^/]+\/)*(violet-[a-z0-9-]+)(?:\.js)?$/;

/**
 * Tags intentionally loaded on demand by view or tab.
 * Every other `vintage-*` tag must be registered by a static runtime import.
 */
const LAZY_TAGS: Readonly<Record<string, ReadonlyMap<string, string>>> = {
  'src/main.ts': new Map([['vintage-member-menu', '@vintage/ui-kit/elements/member-menu']]),
  'src/pages/home.ts': new Map([
    ['vintage-signup-card', '@vintage/ui-kit/elements/signup-card'],
    ['vintage-raid-post', '@vintage/ui-kit/elements/raid-post'],
    ['vintage-officer-strip', '@vintage/ui-kit/elements/officer-strip'],
    ['vintage-poll-card', '@vintage/ui-kit/elements/poll-card'],
  ]),
  'src/pages/officers.ts': new Map([['vintage-loot-desk', '../gear/loot-desk']]),
};

interface ParsedModule {
  definedTags: Set<string>;
  usedTags: Set<string>;
  usedVioletTags: Set<string>;
  staticImports: Set<string>;
  dynamicImports: Set<string>;
  violetSpecifiers: Set<string>;
}

/** Return true when a tagged template's tag is `css` (styles, not HTML markup). */
function isCssTag(tag: ts.LeftHandSideExpression): boolean {
  if (ts.isIdentifier(tag)) return tag.text === 'css';
  if (ts.isExpressionWithTypeArguments(tag) && ts.isIdentifier(tag.expression)) {
    return tag.expression.text === 'css';
  }
  return false;
}

/**
 * True only for declaration-level `import type` (the only form TypeScript's
 * `verbatimModuleSyntax` erases completely; `import { type Foo } from '...'` emits
 * `import {} from '...'` and still executes the module's side effects).
 */
function isErasedImport(clause: ts.ImportClause | undefined): boolean {
  return clause?.isTypeOnly === true;
}

/** Extract `vintage-*` from `*.define({ name: 'vintage-...' })`, else null. */
function definedTagFromCall(node: ts.CallExpression): string | null {
  if (!ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== 'define') {
    return null;
  }
  const arg = node.arguments[0];
  if (!arg || !ts.isObjectLiteralExpression(arg)) return null;
  for (const prop of arg.properties) {
    if (
      ts.isPropertyAssignment(prop) &&
      ts.isIdentifier(prop.name) &&
      prop.name.text === 'name' &&
      ts.isStringLiteral(prop.initializer) &&
      prop.initializer.text.startsWith('vintage-')
    ) {
      return prop.initializer.text;
    }
  }
  return null;
}

/** Extract `vintage-*` or `violet-*` from `*.createElement('...')`, else null. */
function createdTagFromCall(node: ts.CallExpression): string | null {
  if (
    !ts.isPropertyAccessExpression(node.expression) ||
    node.expression.name.text !== 'createElement'
  ) {
    return null;
  }
  const arg = node.arguments[0];
  if (!arg || !ts.isStringLiteral(arg)) return null;
  return arg.text.startsWith('vintage-') || arg.text.startsWith('violet-') ? arg.text : null;
}

/** Extract the specifier from a dynamic `import('...')` or `` import(`...`) `` call, else null. */
function dynamicImportSpec(node: ts.CallExpression): string | null {
  if (node.expression.kind !== ts.SyntaxKind.ImportKeyword) return null;
  const arg = node.arguments[0];
  if (!arg) return null;
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) return arg.text;
  return null;
}

function isTextLiteral(
  node: ts.Node,
): node is
  | ts.StringLiteral
  | ts.NoSubstitutionTemplateLiteral
  | ts.TemplateHead
  | ts.TemplateMiddle
  | ts.TemplateTail {
  return (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
  );
}

function staticImportSpec(node: ts.Node): string | null {
  if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
    return isErasedImport(node.importClause) ? null : node.moduleSpecifier.text;
  }
  if (
    ts.isExportDeclaration(node) &&
    node.moduleSpecifier &&
    ts.isStringLiteral(node.moduleSpecifier)
  ) {
    return node.isTypeOnly ? null : node.moduleSpecifier.text;
  }
  return null;
}

function recordCall(node: ts.CallExpression, out: ParsedModule): void {
  const dynamicSpec = dynamicImportSpec(node);
  if (dynamicSpec) {
    out.dynamicImports.add(dynamicSpec);
    if (dynamicSpec.startsWith('@lushly-dev/violet-elements')) {
      out.violetSpecifiers.add(dynamicSpec);
    }
  }
  const defined = definedTagFromCall(node);
  if (defined) out.definedTags.add(defined);
  const created = createdTagFromCall(node);
  if (created?.startsWith('vintage-')) out.usedTags.add(created);
  if (created?.startsWith('violet-')) out.usedVioletTags.add(created);
}

function recordImportOrExport(
  node: ts.ImportDeclaration | ts.ExportDeclaration,
  out: ParsedModule,
): void {
  if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
    const rawSpec = node.moduleSpecifier.text;
    if (rawSpec.startsWith('@lushly-dev/violet-elements')) {
      out.violetSpecifiers.add(rawSpec);
    }
  }
  const spec = staticImportSpec(node);
  if (spec) out.staticImports.add(spec);
}

function recordTextTags(text: string, out: ParsedModule): void {
  for (const match of text.matchAll(TAG_RE)) out.usedTags.add(match[1]!);
  for (const match of text.matchAll(VIOLET_TAG_RE)) out.usedVioletTags.add(match[1]!);
}

function visitNode(node: ts.Node, out: ParsedModule): void {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    recordImportOrExport(node, out);
    return;
  }
  if (ts.isTaggedTemplateExpression(node) && isCssTag(node.tag)) return;
  if (ts.isCallExpression(node)) recordCall(node, out);
  if (isTextLiteral(node)) recordTextTags(node.text, out);
  ts.forEachChild(node, (child) => visitNode(child, out));
}

/** Extract `vintage-*` / `violet-*` usages, definitions, and runtime specifiers from TS source. */
function parseModule(source: string, fileName = 'file.ts'): ParsedModule {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: ParsedModule = {
    definedTags: new Set<string>(),
    usedTags: new Set<string>(),
    usedVioletTags: new Set<string>(),
    staticImports: new Set<string>(),
    dynamicImports: new Set<string>(),
    violetSpecifiers: new Set<string>(),
  };
  visitNode(sf, out);
  for (const own of out.definedTags) out.usedTags.delete(own);
  return out;
}

/** True when a module runtime-imports the `@vintage/ui-kit` root barrel (statically or dynamically). */
function hasBarrelImport(parsed: ParsedModule): boolean {
  return (
    parsed.staticImports.has('@vintage/ui-kit') || parsed.dynamicImports.has('@vintage/ui-kit')
  );
}

/** Extract `<vintage-*>` or `<violet-*>` tag names from an HTML document using a real HTML parser. */
function tagsInHtml(html: string, prefix = 'vintage-'): Set<string> {
  const win = new Window();
  try {
    const doc = new win.DOMParser().parseFromString(html, 'text/html');
    const tags = new Set<string>();
    for (const el of doc.querySelectorAll('*')) {
      const name = el.tagName.toLowerCase();
      if (name.startsWith(prefix)) tags.add(name);
    }
    return tags;
  } finally {
    win.close();
  }
}

function walkTsFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkTsFiles(full));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) files.push(full);
  }
  return files.sort();
}

function resolveRelative(fromFile: string, spec: string): string | null {
  const base = resolve(dirname(fromFile), spec);
  for (const candidate of [base, `${base}.ts`, join(base, 'index.ts')]) {
    if (candidate.endsWith('.ts') && existsSync(candidate)) return candidate;
  }
  return null;
}

function resolveUiKit(spec: string): string | null {
  const sub = spec === '@vintage/ui-kit' ? '.' : `./${spec.slice('@vintage/ui-kit/'.length)}`;
  const target = UI_KIT_PKG.exports[sub];
  if (!target) return null;
  const resolved = resolve(UI_KIT_ROOT, target);
  return resolved.endsWith('.ts') && existsSync(resolved) ? resolved : null;
}

/** Resolve a local or `@vintage/ui-kit` specifier to a concrete `.ts` file, or null if external. */
function resolveSpecifier(fromFile: string, spec: string): string | null {
  if (spec.startsWith('.')) return resolveRelative(fromFile, spec);
  if (spec === '@vintage/ui-kit' || spec.startsWith('@vintage/ui-kit/')) {
    return resolveUiKit(spec);
  }
  return null;
}

const parseCache = new Map<string, ParsedModule>();
function getParsed(file: string): ParsedModule {
  let parsed = parseCache.get(file);
  if (!parsed) {
    parsed = parseModule(readFileSync(file, 'utf8'), file);
    parseCache.set(file, parsed);
  }
  return parsed;
}

function addAll<T>(target: Set<T>, values: Iterable<T>): void {
  for (const v of values) target.add(v);
}

/** Follow static runtime imports from `roots`, returning visited files and registered tags. */
function collectReachable(roots: string[]): {
  files: Set<string>;
  registeredTags: Set<string>;
  registeredVioletTags: Set<string>;
} {
  const files = new Set<string>();
  const registeredTags = new Set<string>();
  const registeredVioletTags = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (files.has(current)) continue;
    files.add(current);
    const parsed = getParsed(current);
    addAll(registeredTags, parsed.definedTags);
    for (const spec of parsed.staticImports) {
      const violetMatch = VIOLET_IMPORT_RE.exec(spec);
      if (violetMatch) registeredVioletTags.add(violetMatch[1]!);
      const target = resolveSpecifier(current, spec);
      if (target && !files.has(target)) queue.push(target);
    }
  }
  return { files, registeredTags, registeredVioletTags };
}

/** True when `source` is a single side-effect import of one vendored Violet primitive. */
function isSingleVioletPrimitiveWrapper(source: string, fileName = 'primitive.ts'): boolean {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  if (sf.statements.length !== 1) return false;
  const stmt = sf.statements[0]!;
  return (
    ts.isImportDeclaration(stmt) &&
    stmt.importClause === undefined &&
    ts.isStringLiteral(stmt.moduleSpecifier) &&
    VIOLET_IMPORT_RE.test(stmt.moduleSpecifier.text)
  );
}

function renderedChildrenOf(
  current: string,
  parsed: ParsedModule,
  tagToFile: ReadonlyMap<string, string>,
): string[] {
  const next: string[] = [];
  for (const tag of parsed.usedTags) {
    const target = tagToFile.get(tag);
    if (target) next.push(target);
  }
  for (const spec of parsed.staticImports) {
    const target = resolveSpecifier(current, spec);
    if (target && getParsed(target).definedTags.size === 0) next.push(target);
  }
  return next;
}

/**
 * Collect `<violet-*>` tags actually rendered by `rootFile` and its reachable templates:
 * plain helper modules are followed by static import, while custom-element modules
 * (`definedTags.size > 0`) are followed only when one of their tags is actually rendered.
 */
function collectRenderedVioletTags(
  rootFile: string,
  tagToFile: ReadonlyMap<string, string>,
  overrideSource?: string,
): Set<string> {
  const visited = new Set<string>();
  const violetTags = new Set<string>();
  const queue = [rootFile];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    const parsed =
      current === rootFile && overrideSource !== undefined
        ? parseModule(overrideSource, current)
        : getParsed(current);
    addAll(violetTags, parsed.usedVioletTags);
    for (const target of renderedChildrenOf(current, parsed, tagToFile)) {
      if (!visited.has(target)) queue.push(target);
    }
  }
  return violetTags;
}

/** Report Violet primitives statically registered by `source` at `fromFile` but never rendered. */
function unusedPageVioletForSource(
  source: string,
  fromFile: string,
  tagToFile: ReadonlyMap<string, string>,
): string[] {
  const parsed = parseModule(source, fromFile);
  const roots: string[] = [];
  for (const spec of parsed.staticImports) {
    const target = resolveSpecifier(fromFile, spec);
    if (target) roots.push(target);
  }
  const registered = collectReachable(roots).registeredVioletTags;
  const rendered = collectRenderedVioletTags(fromFile, tagToFile, source);
  return [...registered].filter((tag) => !rendered.has(tag)).sort();
}

/** Collect Violet primitives imported directly (outside child `elements/` modules) by `file`. */
function directVioletImportsOf(file: string): Set<string> {
  const parsed = getParsed(file);
  const elementsDir = join(UI_KIT_SRC, 'elements') + sep;
  const directRoots: string[] = [];
  const registered = new Set<string>();
  for (const spec of parsed.staticImports) {
    const violetMatch = VIOLET_IMPORT_RE.exec(spec);
    if (violetMatch) registered.add(violetMatch[1]!);
    const target = resolveSpecifier(file, spec);
    if (target && !target.startsWith(elementsDir)) directRoots.push(target);
  }
  for (const tag of collectReachable(directRoots).registeredVioletTags) registered.add(tag);
  return registered;
}

/** Report missing and unused Violet primitives for synthetic `source` at `fromFile`. */
function checkVioletForSource(
  source: string,
  fromFile: string,
): { missing: string[]; unused: string[] } {
  const parsed = parseModule(source, fromFile);
  const registered = new Set<string>();
  const directRoots: string[] = [];
  for (const spec of parsed.staticImports) {
    const violetMatch = VIOLET_IMPORT_RE.exec(spec);
    if (violetMatch) registered.add(violetMatch[1]!);
    const target = resolveSpecifier(fromFile, spec);
    if (target) directRoots.push(target);
  }
  for (const tag of collectReachable(directRoots).registeredVioletTags) registered.add(tag);
  return {
    missing: [...parsed.usedVioletTags].filter((tag) => !registered.has(tag)).sort(),
    unused: [...registered].filter((tag) => !parsed.usedVioletTags.has(tag)).sort(),
  };
}

/** True when `tag` is an explicitly allowlisted lazy tag whose dynamic import defines it. */
function isRegisteredLazyTag(
  file: string,
  parsed: ParsedModule,
  tag: string,
  lazyTags: ReadonlyMap<string, string> | undefined,
): boolean {
  const expectedSpec = lazyTags?.get(tag);
  if (!expectedSpec || !parsed.dynamicImports.has(expectedSpec)) return false;
  const target = resolveSpecifier(file, expectedSpec);
  return target != null && collectReachable([target]).registeredTags.has(tag);
}

/** Report `<vintage-*>` tags used in `source` that are not statically registered by its imports. */
function missingTagsForSource(
  source: string,
  fromFile: string,
  preRegistered: Set<string> = new Set(),
): string[] {
  const parsed = parseModule(source, fromFile);
  const registered = new Set(preRegistered);
  for (const tag of parsed.definedTags) registered.add(tag);
  const roots: string[] = [];
  for (const spec of parsed.staticImports) {
    const target = resolveSpecifier(fromFile, spec);
    if (target) roots.push(target);
  }
  for (const tag of collectReachable(roots).registeredTags) registered.add(tag);
  return [...parsed.usedTags].filter((tag) => !registered.has(tag)).sort();
}

describe('vintage-* element import checker (self-tests)', () => {
  const samplePage = join(WEB_SRC, 'pages', 'synthetic.ts');

  it('catches a page that renders a vintage-* tag without importing it', () => {
    const src = `
      import { html } from '@lushly-dev/fast-element';
      const tpl = html\`<vintage-sign-in-card></vintage-sign-in-card>\`;
    `;
    expect(missingTagsForSource(src, samplePage)).toEqual(['vintage-sign-in-card']);
  });

  it('catches declaration-level import type, which TypeScript erases at runtime', () => {
    const src = `
      import type { LedgerRaid } from '@vintage/ui-kit/elements/boss-ledger';
      const tpl = html\`<vintage-boss-ledger></vintage-boss-ledger>\`;
    `;
    expect(missingTagsForSource(src, samplePage)).toEqual(['vintage-boss-ledger']);
  });

  it('does not let an arbitrary dynamic import satisfy static tag registration', () => {
    const src = `
      const unused = () => import('@vintage/ui-kit/elements/sign-in-card');
      const tpl = html\`<vintage-sign-in-card></vintage-sign-in-card>\`;
    `;
    expect(missingTagsForSource(src, samplePage)).toEqual(['vintage-sign-in-card']);
  });

  it('catches runtime barrel imports including inline type imports and template-literal dynamic imports', () => {
    expect(hasBarrelImport(parseModule(`import '@vintage/ui-kit';`, samplePage))).toBe(true);
    expect(
      hasBarrelImport(
        parseModule(`import { type LedgerRaid } from '@vintage/ui-kit';`, samplePage),
      ),
    ).toBe(true);
    expect(
      hasBarrelImport(parseModule(`const load = () => import(\`@vintage/ui-kit\`);`, samplePage)),
    ).toBe(true);
    expect(
      hasBarrelImport(
        parseModule(`import type { LedgerRaid } from '@vintage/ui-kit';`, samplePage),
      ),
    ).toBe(false);
  });

  it('accepts side-effect and value subpath imports, including nested child elements', () => {
    const src = `
      import '@vintage/ui-kit/elements/calendar-desk';
      import { EMPTY_COUNTS, type SignupCounts } from '@vintage/ui-kit/elements/signup-card';
      const tpl = html\`<vintage-calendar-desk></vintage-calendar-desk><vintage-raid-month></vintage-raid-month><vintage-signup-card></vintage-signup-card>\`;
    `;
    expect(missingTagsForSource(src, samplePage)).toEqual([]);
  });

  it('ignores comments and CSS tagged templates', () => {
    const src = `
      // <vintage-does-not-exist></vintage-does-not-exist>
      const styles = css\`vintage-also-css { display: block; }\`;
      const tpl = html\`<div>ok</div>\`;
    `;
    expect(missingTagsForSource(src, samplePage)).toEqual([]);
  });

  it('extracts vintage-* tags from HTML while ignoring comments and style blocks', () => {
    const html = `
      <!-- <vintage-comment-only></vintage-comment-only> -->
      <style>vintage-logo-header:not(:defined) { visibility: hidden; }</style>
      <vintage-logo-header><vintage-member-menu></vintage-member-menu></vintage-logo-header>
    `;
    expect([...tagsInHtml(html)].sort()).toEqual(['vintage-logo-header', 'vintage-member-menu']);
  });

  it('catches missing and unused violet-* primitive imports', () => {
    const sampleElement = join(UI_KIT_SRC, 'elements', 'synthetic.ts');
    const missingSrc = `
      import { html } from '@lushly-dev/fast-element';
      const tpl = html\`<violet-switch></violet-switch>\`;
    `;
    expect(checkVioletForSource(missingSrc, sampleElement)).toEqual({
      missing: ['violet-switch'],
      unused: [],
    });

    const unusedSrc = `
      import '@lushly-dev/violet-elements/dist/switch/violet-switch';
      import '@lushly-dev/violet-elements/dist/badge/violet-badge';
      import { html } from '@lushly-dev/fast-element';
      const tpl = html\`<violet-switch></violet-switch>\`;
    `;
    expect(checkVioletForSource(unusedSrc, sampleElement)).toEqual({
      missing: [],
      unused: ['violet-badge'],
    });
  });

  it('rejects primitive wrappers with dynamic imports, extra statements, or non-Violet imports', () => {
    expect(
      isSingleVioletPrimitiveWrapper(
        `import '@lushly-dev/violet-elements/dist/switch/violet-switch';\n`,
      ),
    ).toBe(true);
    expect(
      isSingleVioletPrimitiveWrapper(
        `import '@lushly-dev/violet-elements/dist/option/violet-option';\nawait import('@lushly-dev/violet-elements/dist/switch/violet-switch');\n`,
      ),
    ).toBe(false);
    expect(isSingleVioletPrimitiveWrapper(`import './badge';\n`)).toBe(false);
    expect(
      isSingleVioletPrimitiveWrapper(
        `import type {} from '@lushly-dev/violet-elements/dist/badge/violet-badge';\n`,
      ),
    ).toBe(false);
  });

  it('catches an unused custom-element import on a page even when that element uses its own Violet primitives', () => {
    const tagToFile = new Map<string, string>();
    for (const file of [...walkTsFiles(join(UI_KIT_SRC, 'elements')), ...walkTsFiles(WEB_SRC)]) {
      for (const tag of getParsed(file).definedTags) tagToFile.set(tag, file);
    }
    const src = `
      import '@vintage/ui-kit/elements/theme-switch';
      import { html } from '@lushly-dev/fast-element';
      const tpl = html\`<div>no theme switch rendered here</div>\`;
    `;
    expect(unusedPageVioletForSource(src, samplePage, tagToFile)).toEqual(['violet-switch']);
  });
});

describe('vintage-* element imports across @vintage/web and @vintage/ui-kit', () => {
  const mainFile = join(WEB_SRC, 'main.ts');
  const galleryFile = join(WEB_SRC, 'pages', 'gallery.ts');
  const webFiles = walkTsFiles(WEB_SRC);
  const uiKitElementFiles = walkTsFiles(join(UI_KIT_SRC, 'elements'));

  it('exports every ui-kit element module on its own subpath', () => {
    const missing: string[] = [];
    for (const file of uiKitElementFiles) {
      const parsed = getParsed(file);
      if (parsed.definedTags.size === 0) continue;
      const name = relative(join(UI_KIT_SRC, 'elements'), file).replace(/\.ts$/, '');
      const key = `./elements/${name}`;
      if (UI_KIT_PKG.exports[key] !== `./src/elements/${name}.ts`) {
        missing.push(key);
      }
    }
    expect(missing).toEqual([]);
  });

  it('never runtime-imports the @vintage/ui-kit root barrel in production web code', () => {
    const offenders: string[] = [];
    for (const file of webFiles) {
      if (file === galleryFile) continue;
      if (hasBarrelImport(getParsed(file))) {
        offenders.push(relative(WEB_ROOT, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('registers every vintage-* tag used in index.html from main.ts', () => {
    const html = readFileSync(join(WEB_ROOT, 'index.html'), 'utf8');
    const used = tagsInHtml(html);
    const { registeredTags } = collectReachable([mainFile]);
    const missing = [...used]
      .filter(
        (tag) =>
          !registeredTags.has(tag) &&
          !isRegisteredLazyTag(mainFile, getParsed(mainFile), tag, LAZY_TAGS['src/main.ts']),
      )
      .sort();
    expect(missing).toEqual([]);
  });

  it('registers every vintage-* tag each web page or module renders', () => {
    const shellTags = collectReachable([mainFile]).registeredTags;
    const failures: string[] = [];
    for (const file of webFiles) {
      const parsed = getParsed(file);
      if (parsed.usedTags.size === 0) continue;
      const relPath = relative(WEB_ROOT, file).split(sep).join('/');
      const reachable = collectReachable([file]).registeredTags;
      const lazyTags = LAZY_TAGS[relPath];
      const missing = [...parsed.usedTags]
        .filter(
          (tag) =>
            !shellTags.has(tag) &&
            !reachable.has(tag) &&
            !isRegisteredLazyTag(file, parsed, tag, lazyTags),
        )
        .sort();
      if (missing.length > 0) {
        failures.push(`${relPath}: missing ${missing.join(', ')}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('registers every child vintage-* tag inside each ui-kit element module', () => {
    const failures: string[] = [];
    for (const file of uiKitElementFiles) {
      const parsed = getParsed(file);
      if (parsed.usedTags.size === 0) continue;
      const reachable = collectReachable([file]).registeredTags;
      const missing = [...parsed.usedTags].filter((tag) => !reachable.has(tag)).sort();
      if (missing.length > 0) {
        failures.push(`${relative(UI_KIT_ROOT, file)}: missing ${missing.join(', ')}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('keeps officer tools and unused Violet primitives off the entry and home page', () => {
    const homeFile = join(WEB_SRC, 'pages', 'home.ts');
    const { registeredTags, registeredVioletTags } = collectReachable([mainFile, homeFile]);
    const officerTools = [
      'vintage-tonight',
      'vintage-agent-panel',
      'vintage-calendar-desk',
      'vintage-coordinator-desk',
      'vintage-progress-desk',
      'vintage-polls-desk',
      'vintage-recruiting-desk',
      'vintage-roster-desk',
      'vintage-application-questions',
      'vintage-applications-desk',
      'vintage-guild-profile-desk',
      'vintage-guild-theme-desk',
    ];
    expect(officerTools.filter((tag) => registeredTags.has(tag))).toEqual([]);
    expect([...registeredVioletTags].sort()).toEqual([]);
    expect([...registeredTags].sort()).toEqual([
      'vintage-boss-ledger',
      'vintage-figure',
      'vintage-hero',
      'vintage-home-page',
      'vintage-logo-header',
    ]);
  });
});

describe('violet-* primitive imports across @vintage/ui-kit and @vintage/web', () => {
  const mainFile = join(WEB_SRC, 'main.ts');
  const galleryFile = join(WEB_SRC, 'pages', 'gallery.ts');
  const webFiles = walkTsFiles(WEB_SRC);
  const webPageFiles = walkTsFiles(join(WEB_SRC, 'pages'));
  const uiKitFiles = walkTsFiles(UI_KIT_SRC);
  const uiKitElementFiles = walkTsFiles(join(UI_KIT_SRC, 'elements'));
  const tagToFile = new Map<string, string>();
  for (const file of [...uiKitElementFiles, ...webFiles]) {
    for (const tag of getParsed(file).definedTags) tagToFile.set(tag, file);
  }

  it('keeps every @lushly-dev/violet-elements import inside packages/ui-kit/src/primitives/, one primitive per file', () => {
    const outside: string[] = [];
    for (const file of [...uiKitFiles, ...webFiles]) {
      const parsed = getParsed(file);
      if (parsed.violetSpecifiers.size === 0) continue;
      if (!file.startsWith(UI_KIT_PRIMITIVES_DIR + sep)) {
        outside.push(relative(resolve(WEB_ROOT, '../..'), file).split(sep).join('/'));
      }
    }
    expect(outside).toEqual([]);

    expect(existsSync(UI_KIT_PRIMITIVES_DIR)).toBe(true);
    const primitiveFiles = walkTsFiles(UI_KIT_PRIMITIVES_DIR);
    expect(primitiveFiles.length).toBeGreaterThan(0);

    const invalidWrappers: string[] = [];
    for (const file of primitiveFiles) {
      if (!isSingleVioletPrimitiveWrapper(readFileSync(file, 'utf8'), file)) {
        invalidWrappers.push(relative(UI_KIT_SRC, file).split(sep).join('/'));
      }
    }
    expect(invalidWrappers).toEqual([]);
  });

  it('registers every violet-* tag rendered by each ui-kit element and imports no unused primitives', () => {
    const failures: string[] = [];
    for (const file of uiKitElementFiles) {
      const parsed = getParsed(file);
      const reachable = collectReachable([file]).registeredVioletTags;
      const direct = directVioletImportsOf(file);
      const relPath = relative(UI_KIT_ROOT, file).split(sep).join('/');

      const missing = [...parsed.usedVioletTags].filter((tag) => !reachable.has(tag)).sort();
      if (missing.length > 0) failures.push(`${relPath}: missing ${missing.join(', ')}`);

      const unused = [...direct].filter((tag) => !parsed.usedVioletTags.has(tag)).sort();
      if (unused.length > 0) failures.push(`${relPath}: unused ${unused.join(', ')}`);
    }
    expect(failures).toEqual([]);
  });

  it('loads only violet-switch for vintage-theme-switch', () => {
    const themeSwitch = join(UI_KIT_SRC, 'elements', 'theme-switch.ts');
    const { registeredVioletTags } = collectReachable([themeSwitch]);
    expect([...registeredVioletTags].sort()).toEqual(['violet-switch']);
  });

  it('registers every violet-* tag used in index.html and web modules', () => {
    const shellViolet = collectReachable([mainFile]).registeredVioletTags;
    const htmlViolet = tagsInHtml(readFileSync(join(WEB_ROOT, 'index.html'), 'utf8'), 'violet-');
    expect([...htmlViolet].filter((tag) => !shellViolet.has(tag))).toEqual([]);

    const missingFailures: string[] = [];
    for (const file of webFiles) {
      const parsed = getParsed(file);
      if (parsed.usedVioletTags.size === 0) continue;
      const reachable = collectReachable([file]).registeredVioletTags;
      const missing = [...parsed.usedVioletTags]
        .filter((tag) => !shellViolet.has(tag) && !reachable.has(tag))
        .sort();
      if (missing.length > 0) {
        missingFailures.push(
          `${relative(WEB_ROOT, file).split(sep).join('/')}: missing ${missing.join(', ')}`,
        );
      }
    }
    expect(missingFailures).toEqual([]);
  });

  it('loads no unused violet-* primitives on any production web page', () => {
    const unusedFailures: string[] = [];
    for (const file of webPageFiles) {
      if (file === galleryFile) continue;
      const { registeredVioletTags } = collectReachable([file]);
      const renderedVioletTags = collectRenderedVioletTags(file, tagToFile);
      const unused = [...registeredVioletTags].filter((tag) => !renderedVioletTags.has(tag)).sort();
      if (unused.length > 0) {
        unusedFailures.push(
          `${relative(WEB_ROOT, file).split(sep).join('/')}: unused ${unused.join(', ')}`,
        );
      }
    }
    expect(unusedFailures).toEqual([]);
  });
});
