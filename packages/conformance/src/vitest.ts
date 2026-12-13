import { describe, it } from 'vitest'
import type { Compiler, Engine } from '@tybis/core'
import type { Case, CaseResult, XFail } from './case.js'
import { runCompilerCase, runEngineCase } from './harness.js'

/** One vitest test per case: unsupported cases are skipped, and failures throw. */
function report(result: CaseResult, skip: () => void): void {
    if (result.status === 'unsupported') skip()
    if (result.status === 'failed') throw new Error(result.message)
}

/** Run the compiler suite on `compiler` as a vitest `describe` block, one test per case. */
export function describeCompiler(
    compiler: Compiler<string, string, any, any, any>,
    opts: { cases: readonly Case[]; xfail?: XFail },
): void {
    describe(`compiler conformance: ${compiler.name}`, () => {
        for (const c of opts.cases) {
            it(c.id, ctx => report(runCompilerCase(compiler, c, opts.xfail), () => ctx.skip()))
        }
    })
}

/**
 * Run the engine suite on `engine` as a vitest `describe` block, one test per case. With
 * `tableMode`, each case also runs reading its fixtures from tables the engine loads.
 */
export function describeEngine(
    engine: Engine,
    opts: { cases: readonly Case[]; xfail?: XFail; tableMode?: boolean },
): void {
    describe(`engine conformance: ${engine.name}`, () => {
        for (const c of opts.cases) {
            it(c.id, async ctx => {
                report(await runEngineCase(engine, c, { xfail: opts.xfail }), () => ctx.skip())
            })
            if (opts.tableMode) {
                it(`${c.id} [table mode]`, async ctx => {
                    const result = await runEngineCase(engine, c, {
                        xfail: opts.xfail,
                        tableMode: true,
                    })
                    report(result, () => ctx.skip())
                })
            }
        }
    })
}
