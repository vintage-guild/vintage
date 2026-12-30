// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = resolve(WEB_ROOT, '../..');
const WEB_SRC = join(WEB_ROOT, 'src');
const WEB_FIXTURES_DIR = join(WEB_SRC, 'fixtures');
const UI_KIT_SRC = join(REPO_ROOT, 'packages/ui-kit/src');
const WOW_DATA_SRC = join(REPO_ROOT, 'libs/wow-data/src');
const COMP_SOLVER_SRC = join(REPO_ROOT, 'libs/comp-solver/src');
const GUILD_KIT_TIERS = join(REPO_ROOT, 'packages/guild-kit/src/tiers.ts');
const GUILD_KIT_ZONED = join(REPO_ROOT, 'packages/guild-kit/src/zoned.ts');

function dynamicImportSpec(node: ts.CallExpression): string | null {
  if (node.expression.kind !== ts.SyntaxKind.ImportKeyword) return null;
  const arg = node.arguments[0];
  if (!arg) return null;
  return ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg) ? arg.text : null;
}

function moduleSpecFromNode(node: ts.Node): string | null {
  if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
    return node.importClause?.isTypeOnly === true ? null : node.moduleSpecifier.text;
  }
  if (
    ts.isExportDeclaration(node) &&
    node.moduleSpecifier &&
    ts.isStringLiteral(node.moduleSpecifier)
  ) {
    return node.isTypeOnly ? null : node.moduleSpecifier.text;
  }
  return ts.isCallExpression(node) ? dynamicImportSpec(node) : null;
}

/** Extract runtime import/re-export specifiers from TypeScript source (erased `import type` omitted). */
function runtimeSpecifiers(source: string, fileName = 'file.ts'): Set<string> {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const specs = new Set<string>();
  const visit = (node: ts.Node) => {
    const spec = moduleSpecFromNode(node);
    if (spec) specs.add(spec);
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return specs;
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

function resolveRelativeTs(fromFile: string, spec: string): string | null {
  const base = resolve(dirname(fromFile), spec);
  for (const candidate of [base, `${base}.ts`, join(base, 'index.ts')]) {
    if (candidate.endsWith('.ts') && existsSync(candidate)) return candidate;
  }
  return null;
}

/** Collect all local `.ts` files and external specifiers reachable via runtime imports from `roots`. */
function collectRuntimeGraph(roots: string[]): {
  localFiles: Set<string>;
  externalSpecs: Set<string>;
} {
  const localFiles = new Set<string>();
  const externalSpecs = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (localFiles.has(file)) continue;
    localFiles.add(file);
    for (const spec of runtimeSpecifiers(readFileSync(file, 'utf8'), file)) {
      if (spec.startsWith('.')) {
        const target = resolveRelativeTs(file, spec);
        if (target && !localFiles.has(target)) queue.push(target);
      } else {
        externalSpecs.add(spec);
      }
    }
  }
  return { localFiles, externalSpecs };
}

function normalizePath(p: string): string {
  return p.split(sep).join('/');
}

interface OutputChunkLike {
  type: 'chunk' | 'asset';
  fileName: string;
  isEntry?: boolean;
  imports?: string[];
  modules?: Record<string, { renderedLength: number }>;
}

/**
 * Forbidden module patterns for `/` (entry + home static bundle graph):
 * zod, afd-core, server guild-kit (anything besides `tiers.ts` and `zoned.ts`), the raid solver and schemas,
 * raids' comp adapter, and wow-data's Zod schemas / journal parser.
 */
const FORBIDDEN_HOME_MODULES: readonly { label: string; pattern: RegExp }[] = [
  {
    label: 'signed-in elements',
    pattern:
      /packages\/ui-kit\/src\/elements\/(member-menu|signup-card|raid-post|poll-card|officer-strip)\.ts$/,
  },
  { label: 'zod', pattern: /\/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?zod\// },
  { label: '@lushly-dev/afd-core', pattern: /afd-core/ },
  {
    label: '@vintage/guild-kit (non-helper)',
    pattern: /packages\/guild-kit\/src\/(?!tiers\.ts$|zoned\.ts$)/,
  },
  {
    label: '@vintage/comp-solver (non-helper)',
    pattern: /libs\/comp-solver\/src\/(?!types\.ts$|kinds\.ts$|parts\.ts$)/,
  },
  { label: '@vintage/raids comp adapter', pattern: /modules\/raids\/src\/domain\/comp\.ts$/ },
  {
    label: '@vintage/wow-data (schemas/journal)',
    pattern: /libs\/wow-data\/src\/(schemas|journal)\.ts$/,
  },
];

function findForbiddenHomeModules(moduleIds: readonly string[]): string[] {
  const hits: string[] = [];
  for (const rawId of moduleIds) {
    const id = normalizePath(rawId);
    for (const { label, pattern } of FORBIDDEN_HOME_MODULES) {
      if (pattern.test(id)) {
        hits.push(`${label}: ${id}`);
      }
    }
  }
  return hits.sort();
}

function unauthorizedExternals(specs: Iterable<string>, allowed: ReadonlySet<string>): string[] {
  return [...specs].filter((s) => !allowed.has(s)).sort();
}

describe('home bundle isolation checker (self-tests)', () => {
  it('catches runtime imports including inline type imports and dynamic template imports, while ignoring import type', () => {
    expect([
      ...runtimeSpecifiers(`import { type Tier, tierAllows } from '@vintage/guild-kit';`),
    ]).toEqual(['@vintage/guild-kit']);
    expect([...runtimeSpecifiers(`import { type Tier } from '@vintage/guild-kit';`)]).toEqual([
      '@vintage/guild-kit',
    ]);
    expect([...runtimeSpecifiers(`const load = () => import(\`@vintage/comp-solver\`);`)]).toEqual([
      '@vintage/comp-solver',
    ]);
    expect([...runtimeSpecifiers(`import type { Tier } from '@vintage/guild-kit';`)]).toEqual([]);
  });

  it('rejects forbidden workspace subpaths and self-references in helper external allowlists', () => {
    const helperAllowed = new Set(['@vintage/wow-data']);
    const compSolverPkg = ['@vintage', 'comp-solver'].join('/');
    expect(
      unauthorizedExternals(
        runtimeSpecifiers(`
          import { DEFAULT_GAME_FLAVOR } from '@vintage/wow-data';
          import { classSchema } from '@vintage/wow-data/schemas';
          import { latestExpansion } from '@vintage/wow-data/journal';
          import { solveComp } from '${compSolverPkg}';
        `),
        helperAllowed,
      ),
    ).toEqual([compSolverPkg, '@vintage/wow-data/journal', '@vintage/wow-data/schemas']);

    expect(
      unauthorizedExternals(
        runtimeSpecifiers(`export { latestExpansion } from '@vintage/wow-data/journal';`),
        new Set(),
      ),
    ).toEqual(['@vintage/wow-data/journal']);
  });

  it('flags zod, afd-core, guild-kit server code, and the raid solver in module lists', () => {
    const bad = findForbiddenHomeModules([
      '/repo/node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/schemas.js',
      '/repo/node_modules/@lushly-dev/afd-core/dist/result.js',
      '/repo/packages/guild-kit/src/confirm.ts',
      '/repo/libs/comp-solver/src/solve.ts',
      '/repo/modules/raids/src/domain/comp.ts',
      '/repo/libs/wow-data/src/schemas.ts',
    ]);
    expect(bad).toHaveLength(6);

    const allowed = findForbiddenHomeModules([
      '/repo/packages/guild-kit/src/tiers.ts',
      '/repo/packages/guild-kit/src/zoned.ts',
      '/repo/libs/comp-solver/src/types.ts',
      '/repo/libs/comp-solver/src/kinds.ts',
      '/repo/libs/wow-data/src/index.ts',
      '/repo/modules/raids/src/domain/guess.ts',
    ]);
    expect(allowed).toEqual([]);
  });
});

describe('shared package helper subpaths (static imports)', () => {
  it('never runtime-imports @vintage/guild-kit root barrel in production web code', () => {
    const offenders: string[] = [];
    for (const file of walkTsFiles(WEB_SRC)) {
      if (file.startsWith(WEB_FIXTURES_DIR + sep)) continue;
      if (runtimeSpecifiers(readFileSync(file, 'utf8'), file).has('@vintage/guild-kit')) {
        offenders.push(normalizePath(relative(WEB_ROOT, file)));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('never runtime-imports @vintage/comp-solver root barrel in @vintage/ui-kit', () => {
    const offenders: string[] = [];
    for (const file of walkTsFiles(UI_KIT_SRC)) {
      if (runtimeSpecifiers(readFileSync(file, 'utf8'), file).has('@vintage/comp-solver')) {
        offenders.push(normalizePath(relative(REPO_ROOT, file)));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('keeps zod, schemas, journal, and all external runtime deps out of @vintage/wow-data root', () => {
    const { localFiles, externalSpecs } = collectRuntimeGraph([join(WOW_DATA_SRC, 'index.ts')]);
    expect(unauthorizedExternals(externalSpecs, new Set())).toEqual([]);
    const localNames = [...localFiles].map((f) => normalizePath(relative(WOW_DATA_SRC, f))).sort();
    expect(localNames).not.toContain('schemas.ts');
    expect(localNames).not.toContain('journal.ts');
  });

  it('keeps zod, schema subpaths, and the raid solver out of @vintage/comp-solver helper subpaths', () => {
    const roots = [
      join(COMP_SOLVER_SRC, 'types.ts'),
      join(COMP_SOLVER_SRC, 'kinds.ts'),
      join(COMP_SOLVER_SRC, 'parts.ts'),
    ];
    const { localFiles, externalSpecs } = collectRuntimeGraph(roots);
    expect(unauthorizedExternals(externalSpecs, new Set(['@vintage/wow-data']))).toEqual([]);
    const localNames = [...localFiles]
      .map((f) => normalizePath(relative(COMP_SOLVER_SRC, f)))
      .sort();
    expect(localNames).toEqual(['kinds.ts', 'parts.ts', 'types.ts']);
  });

  it('keeps @vintage/guild-kit/tiers and /zoned dependency-free', () => {
    for (const file of [GUILD_KIT_TIERS, GUILD_KIT_ZONED]) {
      expect([...runtimeSpecifiers(readFileSync(file, 'utf8'), file)]).toEqual([]);
    }
  });
});

function collectStaticChunkGraph(
  byFile: ReadonlyMap<string, OutputChunkLike>,
  roots: readonly string[],
): Set<string> {
  const visited = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const dep of byFile.get(current)?.imports ?? []) {
      if (!visited.has(dep)) queue.push(dep);
    }
  }
  return visited;
}

describe('production entry and home bundle (#591, #592)', () => {
  it('keeps signed-in elements and server dependencies out of entry and home chunks', {
    timeout: 30_000,
  }, async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    let resolvedIsProduction = false;
    process.env.NODE_ENV = 'production';
    let built: Awaited<ReturnType<typeof build>>;
    try {
      built = await build({
        root: WEB_ROOT,
        configFile: join(WEB_ROOT, 'vite.config.ts'),
        mode: 'production',
        logLevel: 'silent',
        plugins: [
          {
            name: 'assert-production-mode',
            configResolved(config) {
              resolvedIsProduction = config.isProduction;
            },
          },
        ],
        build: { write: false },
      });
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }

    expect(resolvedIsProduction, 'Vite must build in production mode').toBe(true);
    const first = Array.isArray(built) ? built[0] : built;
    const outputs = (first && 'output' in first
      ? first.output
      : []) as unknown as OutputChunkLike[];
    const chunks = outputs.filter((o) => o.type === 'chunk');
    const byFile = new Map(chunks.map((c) => [c.fileName, c]));

    const entry = chunks.find((c) => c.isEntry);
    const home = chunks.find((c) => /^assets\/home-[^/]+\.js$/.test(c.fileName));
    expect(entry, 'entry chunk must exist').toBeDefined();
    expect(home, 'home chunk must exist').toBeDefined();

    const visited = collectStaticChunkGraph(byFile, [entry!.fileName, home!.fileName]);
    const reachableModuleIds = [...visited].flatMap((file) =>
      Object.keys(byFile.get(file)?.modules ?? {}),
    );
    expect(reachableModuleIds.length).toBeGreaterThan(0);
    expect(findForbiddenHomeModules(reachableModuleIds)).toEqual([]);
  });
});
