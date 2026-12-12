import { defineConfig } from 'vitest/config'
import { sourceAliases } from '../examples/source-aliases.js'

export default defineConfig({
    // Resolve the workspace packages to source, as tsconfig.base.json does.
    resolve: { alias: sourceAliases },
    test: {
        include: ['implementations/*/*.test.ts', 'archive/**/*.test.ts'],
        testTimeout: 20_000,
    },
})
