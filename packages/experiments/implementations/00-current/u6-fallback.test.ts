import { describe, expect, it } from 'vitest'
import * as ty from '@tybis/core'
import { duckdbSql, f, sqlKit, sqliteSql } from '@tybis/sql'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, readings } from '../../use-cases/u6-fallback/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'A rule can call a lowering @stats exports, and one compiler value per engine version picks native or lowered. ' +
        "The op's helper declares its tokens, so the unadopted query is a type error. " +
        '@stats cannot ship the lowering as a pass that every compiler picks up; each compiler needs a rule.',
}

// --- @stats ---
type F64 = ty.DTFloat<64>
const VarPop = ty.defineVOp({
    kind: '@stats/var_pop',
    args: ty.arg.object({ x: ty.arg.vop('float') }),
    type: () => ({ dtype: ty.dtype('float64'), dshape: 'scalar' }),
})
type VarPopOp = ty.NodeOf<typeof VarPop>
const varPop = <X extends ty.IVExpr<F64>>(x: X) =>
    ty.vOpToVExpr<F64, 'scalar', '@stats/var_pop' | 'dtype:float' | ty.ReqOf<X>>(
        VarPop.make({ x: x.toOp() }) as ty.IVOp<F64, 'scalar'>,
    )
/** var_pop(x) = mean(x*x) - mean(x)*mean(x), as core ops. */
const lowerVarPop = (op: VarPopOp) => {
    const x = ty.vOpToVExpr(op.args.x)
    return x.mul(x).mean().sub(x.mean().mul(x.mean())).toOp()
}

const query = ty
    .table(readings.name, tybisSchema(readings.schema))
    .groupBy({ sensor: true })
    .agg(r => ({ v: varPop(r.x) }))

// --- end-user glue ---
const lowered = sqlKit.on(VarPop, (op, c) => c.compile(lowerVarPop(op)))
const duckdb11 = ty.extend(duckdbSql, {
    name: 'duckdb-1.1+stats',
    rules: [sqlKit.on(VarPop, (op, c) => f`var_pop(${c.compile(op.args.x)})`)],
})
const duckdb08 = ty.extend(duckdbSql, { name: 'duckdb-0.8+stats', rules: [lowered] })
const mySqlite = ty.extend(sqliteSql, { name: 'sqlite+stats', rules: [lowered] })

describe('u6: native implementation with a portable fallback', () => {
    it('uses var_pop on DuckDB 1.1', async () => {
        const q = query.compile(duckdb11)
        expect(q.sql).toContain('var_pop(')
        expectSameRows(await run('duckdb', [readings], q), expected)
    })

    it('falls back to the lowering on DuckDB 0.8', async () => {
        const q = query.compile(duckdb08)
        expect(q.sql).not.toContain('var_pop')
        expectSameRows(await run('duckdb', [readings], q), expected)
    })

    it('uses the lowering on SQLite', async () => {
        const q = query.compile(mySqlite)
        expectSameRows(await run('sqlite', [readings], q), expected)
    })

    it('rejects the query on a compiler that cannot compile it', () => {
        // @ts-expect-error cannot compile: @stats/var_pop
        expect(() => query.compile(sqliteSql)).toThrow('sqlite cannot compile: @stats/var_pop')
    })
})
