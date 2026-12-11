import { fileURLToPath } from 'node:url'
import { rollup } from 'rollup'
import { dts } from 'rollup-plugin-dts'
import type { Plugin } from 'vite'

/**
 * Serves `virtual:tybis-dts`, the type declarations the Monaco editor uses
 * for autocomplete and type errors on `tybis` and `tybis-sql-compiler`.
 *
 * Declarations are bundled from each package's TypeScript source on demand
 * (the same rollup-plugin-dts bundling tsup does for dist/index.d.ts), so the
 * playground needs no prior build and the editor types always match the
 * source. Every source file the bundle reads is a watch dependency, so editing
 * one in dev reloads the declarations.
 */

const VIRTUAL_ID = 'virtual:tybis-dts'
const RESOLVED_ID = '\0' + VIRTUAL_ID

const packageDir = (name: string) => fileURLToPath(new URL(`../${name}/`, import.meta.url))

const PACKAGES = [
    { exportName: 'TYBIS_DTS', moduleName: 'tybis', dir: packageDir('tybis') },
    {
        exportName: 'TYBIS_SQL_COMPILER_DTS',
        moduleName: 'tybis-sql-compiler',
        dir: packageDir('sql-compiler'),
    },
]

async function bundleDeclarations(
    packageDir: string,
): Promise<{ code: string; watchFiles: string[] }> {
    const bundle = await rollup({
        input: `${packageDir}src/index.ts`,
        plugins: [dts({ tsconfig: `${packageDir}tsconfig.json` })],
        // Bare imports (e.g. sql-compiler importing 'tybis') stay as imports;
        // Monaco resolves them to the other declared module.
        external: id => !id.startsWith('.') && !id.startsWith('/') && !id.startsWith('\0'),
    })
    try {
        const { output } = await bundle.generate({ format: 'es' })
        return { code: output[0].code, watchFiles: bundle.watchFiles }
    } finally {
        await bundle.close()
    }
}

export function tybisDts(): Plugin {
    return {
        name: 'tybis-dts',
        resolveId(id) {
            return id === VIRTUAL_ID ? RESOLVED_ID : undefined
        },
        async load(id) {
            if (id !== RESOLVED_ID) return
            const bundles = await Promise.all(PACKAGES.map(pkg => bundleDeclarations(pkg.dir)))
            const lines = PACKAGES.map((pkg, i) => {
                for (const file of bundles[i].watchFiles) this.addWatchFile(file)
                const declaration = `declare module "${pkg.moduleName}" {\n${bundles[i].code}\n}`
                return `export const ${pkg.exportName} = ${JSON.stringify(declaration)}`
            })
            return lines.join('\n')
        },
    }
}
