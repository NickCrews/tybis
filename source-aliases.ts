import { fileURLToPath } from 'node:url'

const source = (path: string) => fileURLToPath(new URL(`./packages/${path}`, import.meta.url))

/**
 * Vitest aliases that resolve the workspace packages to source, so tests run
 * against the current code with no build step, instead of whatever was last
 * built into dist. tsconfig.base.json maps the same imports for tsc.
 */
export const sourceAliases = [
    { find: /^@tybis\/core$/, replacement: source('core/src/index.ts') },
    { find: /^@tybis\/sql$/, replacement: source('sql/src/index.ts') },
    { find: /^@tybis\/sql\/ops$/, replacement: source('sql/src/ops.ts') },
    { find: /^@tybis\/prql$/, replacement: source('prql/src/index.ts') },
]
