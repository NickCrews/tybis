import { describe, expect, it } from 'vitest'
import * as ty from 'tybis'
import { prqlCompiler, prqlKit, toPrql } from 'tybis-prql-compiler'
import { duckdbSql, f, sqlKit, sqliteSql } from 'tybis-sql-compiler'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, readings } from '../../use-cases/u3-ecosystem/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'full',
    notes:
        'tybis ships no compiler of its own; the PRQL compiler stands in for it. ' +
        'Each compiler is a value, and `extend` adds a rule for a 3rd-party op without editing it. ' +
        "The op's helper declares its tokens, so the unglued query is a type error.",
}

// --- @stats ---
type NumOp = ty.IVOp<ty.DTFloat<64> | ty.DTInt<64>>
const Cov = ty.defineVOp({
    kind: '@stats/cov',
    type: (_args: { x: ty.IVOp<ty.DTFloat<64>>; y: ty.IVOp<ty.DTFloat<64>> }) => ({
        dtype: ty.dtype('float64'),
        dshape: 'scalar',
    }),
})
const cov = <X extends ty.IVExpr<ty.DTFloat<64>>, Y extends ty.IVExpr<ty.DTFloat<64>>>(
    x: X,
    y: Y,
) =>
    ty.vOpToVExpr<
        ty.DTFloat<64>,
        'scalar',
        '@stats/cov' | 'dtype:float' | ty.ReqOf<X> | ty.ReqOf<Y>
    >(Cov.make({ x: x.toOp(), y: y.toOp() }, {}) as ty.IVOp<ty.DTFloat<64>, 'scalar'>)

const readings_ = ty.table(readings.name, tybisSchema(readings.schema))
const query = readings_.groupBy({ sensor: true }).agg(r => ({ c: cov(r.x, r.y) }))

// --- end-user glue: the only code that knows about both @stats and the compilers ---
const myPrql = ty.extend(prqlCompiler, {
    name: 'prql+stats',
    rules: [
        prqlKit.on(
            Cov,
            (op, c) => `s"covar_pop({${c.compile(op.args.x)}}, {${c.compile(op.args.y)}})"`,
        ),
    ],
})
const myDuckdb = ty.extend(duckdbSql, {
    name: 'duckdb+stats',
    rules: [
        sqlKit.on(Cov, (op, c) => f`covar_pop(${c.compile(op.args.x)}, ${c.compile(op.args.y)})`),
    ],
})
const mySqlite = ty.extend(sqliteSql, {
    name: 'sqlite+stats',
    rules: [
        sqlKit.on(Cov, (op, c) => {
            // No covariance function: compile the equivalent core ops instead.
            const x = ty.vOpToVExpr(op.args.x as NumOp),
                y = ty.vOpToVExpr(op.args.y as NumOp)
            return c.compile(x.mul(y).mean().sub(x.mean().mul(y.mean())).toOp())
        }),
    ],
})

describe('u3: all four quadrants', () => {
    it('core op × core compiler (PRQL stands in)', () => {
        expect(toPrql(readings_.derive(r => ({ x1: r.x.add(1) })))).toContain('x + 1')
    })

    it('3rd-party op × core compiler', () => {
        expect(ty.compile(query, myPrql)).toContain('covar_pop({x}, {y})')
    })

    it('core op × 3rd-party compiler', () => {
        expect(readings_.derive(r => ({ x1: r.x.add(1) })).compile(duckdbSql).sql).toContain(
            '"x" + 1',
        )
    })

    it('3rd-party op × 3rd-party compiler, before the glue: a type error', () => {
        // @ts-expect-error cannot compile: @stats/cov
        expect(() => query.compile(duckdbSql)).toThrow('duckdb cannot compile: @stats/cov')
    })

    it('3rd-party op × 3rd-party compiler, with the glue (DuckDB)', async () => {
        expectSameRows(await run('duckdb', [readings], query.compile(myDuckdb)), expected)
    })

    it('3rd-party op × 3rd-party compiler, with the glue (SQLite)', async () => {
        expectSameRows(await run('sqlite', [readings], query.compile(mySqlite)), expected)
    })

    it('kinds are plain strings; namespacing is a convention', () => {
        expect(cov(readings_.cols.x, readings_.cols.y).toOp().kind).toBe('@stats/cov')
    })
})
