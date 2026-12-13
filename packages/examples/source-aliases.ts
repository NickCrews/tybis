import { fileURLToPath } from 'node:url'

const source = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url))

/**
 * Vitest aliases that resolve the workspace packages to source, so tests run
 * against the current code instead of whatever was last built into dist.
 */
export const sourceAliases = [
    { find: /^@tybis\/core$/, replacement: source('core/src/index.ts') },
    { find: /^@tybis\/sql$/, replacement: source('sql/src/index.ts') },
    { find: /^@tybis\/sql\/ops$/, replacement: source('sql/src/ops.ts') },
    { find: /^@tybis\/prql$/, replacement: source('prql/src/index.ts') },
]
