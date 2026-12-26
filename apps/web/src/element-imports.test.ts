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
const UI_KIT_PKG = JSON.parse(readFileSync(join(UI_KIT_ROOT, 'package.json'), 'utf8')) as {
  exports: Record<string, string>;
};

const TAG_RE = /<(vintage-[a-z0-9-]+)(?=[\s/>])/g;

/**
 * Tags intentionally loaded on demand (a tab whose element brings `@vintage/loot-table`).
 * Every other `vintage-*` tag must be registered by a static runtime import.
 */
const LAZY_TAGS: Readonly<Record<string, ReadonlyMap<string, string>>> = {
  'src/pages/officers.ts': new Map([['vintage-loot-desk', '../gear/loot-desk']]),
};

interface ParsedModule {
  definedTags: Set<string>;
  usedTags: Set<string>;
  staticImports: Set<string>;
  dynamicImports: Set<string>;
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

/** Extract `vintage-*` from `*.createElement('vintage-...')`, else null. */
function createdTagFromCall(node: ts.CallExpression): string | null {
  if (
    !ts.isPropertyAccessExpression(node.expression) ||
    node.expression.name.text !== 'createElement'
  ) {
    return null;
  }
  const arg = node.arguments[0];
  return arg && ts.isStringLiteral(arg) && arg.text.startsWith('vintage-') ? arg.text : null;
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
  if (dynamicSpec) out.dynamicImports.add(dynamicSpec);
  const defined = definedTagFromCall(node);
  if (defined) out.definedTags.add(defined);
  const created = createdTagFromCall(node);
  if (created) out.usedTags.add(created);
}

function visitNode(node: ts.Node, out: ParsedModule): void {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    const spec = staticImportSpec(node);
    if (spec) out.staticImports.add(spec);
    return;
  }
  if (ts.isTaggedTemplateExpression(node) && isCssTag(node.tag)) return;
  if (ts.isCallExpression(node)) recordCall(node, out);
  if (isTextLiteral(node)) {
    for (const match of node.text.matchAll(TAG_RE)) out.usedTags.add(match[1]!);
  }
  ts.forEachChild(node, (child) => visitNode(child, out));
}

/** Extract `vintage-*` definitions, tag usages, and runtime module specifiers from a TS source. */
function parseModule(source: string, fileName = 'file.ts'): ParsedModule {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: ParsedModule = {
    definedTags: new Set<string>(),
    usedTags: new Set<string>(),
    staticImports: new Set<string>(),
    dynamicImports: new Set<string>(),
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

/** Extract `<vintage-*>` element tag names from an HTML document using a real HTML parser. */
function tagsInHtml(html: string): Set<string> {
  const win = new Window();
  try {
    const doc = new win.DOMParser().parseFromString(html, 'text/html');
    const tags = new Set<string>();
    for (const el of doc.querySelectorAll('*')) {
      const name = el.tagName.toLowerCase();
      if (name.startsWith('vintage-')) tags.add(name);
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

/** Follow static runtime imports from `roots`, returning visited files and registered tags. */
function collectReachable(roots: string[]): { files: Set<string>; registeredTags: Set<string> } {
  const files = new Set<string>();
  const registeredTags = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (files.has(current)) continue;
    files.add(current);
    const parsed = getParsed(current);
    for (const tag of parsed.definedTags) registeredTags.add(tag);
    for (const spec of parsed.staticImports) {
      const target = resolveSpecifier(current, spec);
      if (target && !files.has(target)) queue.push(target);
    }
  }
  return { files, registeredTags };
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
    const missing = [...used].filter((tag) => !registeredTags.has(tag)).sort();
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

  it('keeps officer tools and conversation primitives off the entry and home page', () => {
    const homeFile = join(WEB_SRC, 'pages', 'home.ts');
    const { files, registeredTags } = collectReachable([mainFile, homeFile]);
    const officerTools = [
      'vintage-tonight',
      'vintage-agent-panel',
      'vintage-calendar-desk',
      'vintage-coordinator-desk',
      'vintage-progress-desk',
      'vintage-polls-desk',
      'vintage-recruiting-desk',
      'vintage-roster-desk',
      'vintage-applications-desk',
      'vintage-guild-profile-desk',
      'vintage-guild-theme-desk',
    ];
    expect(officerTools.filter((tag) => registeredTags.has(tag))).toEqual([]);
    expect(files.has(join(UI_KIT_SRC, 'primitives-conversation.ts'))).toBe(false);
    expect([...registeredTags].sort()).toEqual([
      'vintage-boss-ledger',
      'vintage-figure',
      'vintage-hero',
      'vintage-home-page',
      'vintage-logo-header',
      'vintage-member-menu',
      'vintage-officer-strip',
      'vintage-poll-card',
      'vintage-raid-post',
      'vintage-signup-card',
    ]);
  });
});
