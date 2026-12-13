import { defineConfig, mergeConfig } from 'vitest/config'
import baseConfig from '../../vitest.base.config.js'

export default mergeConfig(
    baseConfig,
    defineConfig({
        test: {
            include: ['implementations/*/*.test.ts', 'archive/**/*.test.ts'],
            testTimeout: 20_000,
        },
    }),
)
