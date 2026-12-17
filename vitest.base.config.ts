import { fileURLToPath } from 'node:url'

const source = (path: string) => fileURLToPath(new URL(`./packages/${path}`, import.meta.url))

/**
 * Vitest config shared by every package. Each package's vitest.config.ts
 * merges its own settings onto this one with mergeConfig.
 *
 * It is a plain object rather than defineConfig(...) because vitest is a
 * dependency of each package, not of the repo root, so 'vitest/config' does
 * not resolve from this file.
 */
export default {
    resolve: {
        // Resolve the workspace packages to source, so tests run against the
        // current code with no build step, instead of whatever was last built
        // into dist. tsconfig.base.json maps the same imports for tsc.
        alias: [
            { find: /^@tybis\/core$/, replacement: source('core/src/index.ts') },
            { find: /^@tybis\/sql$/, replacement: source('sql/src/index.ts') },
            { find: /^@tybis\/sql\/ops$/, replacement: source('sql/src/ops.ts') },
            { find: /^@tybis\/prql$/, replacement: source('prql/src/index.ts') },
            { find: /^@tybis\/sqlite$/, replacement: source('sqlite/src/index.ts') },
            { find: /^@tybis\/duckdb$/, replacement: source('duckdb/src/index.ts') },
            { find: /^@tybis\/postgres$/, replacement: source('postgres/src/index.ts') },
            { find: /^@tybis\/conformance$/, replacement: source('conformance/src/index.ts') },
            {
                find: /^@tybis\/conformance\/vitest$/,
                replacement: source('conformance/src/vitest.ts'),
            },
        ],
    },
}
