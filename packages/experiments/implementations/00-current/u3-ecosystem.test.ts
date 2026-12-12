import { describe, expect, it } from 'vitest'
import * as ty from 'tybis'
import { toPrql } from 'tybis-prql-compiler'
import {
    DuckDbSqlCompiler,
    f,
    SqliteSqlCompiler,
    type SqlCompiler,
    type SqlVOp,
    type VOpHandlers,
} from 'tybis-sql-compiler'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, readings } from '../../use-cases/u3-ecosystem/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'tybis ships no compiler of its own; the PRQL compiler stands in for it. It is a closed switch, so @stats cannot teach it cov. ' +
        'Teaching the SQL compilers needs a subclass and casts on the handler record. ' +
        'Nothing statically connects a tree to the compiler that must handle it: the unglued query type-checks and fails at runtime.',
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
type CovOp = ty.NodeOf<typeof Cov>
const cov = (x: ty.IVExpr<ty.DTFloat<64>>, y: ty.IVExpr<ty.DTFloat<64>>) =>
    ty.vOpToVExpr(Cov.make({ x: x.toOp(), y: y.toOp() }, {}) as ty.IVOp<ty.DTFloat<64>, 'scalar'>)

const readings_ = ty.table(readings.name, tybisSchema(readings.schema))
const query = readings_.groupBy({ sensor: true }).agg(r => ({ c: cov(r.x, r.y) }))

// --- end-user glue: the only code that knows about both @stats and @sql ---
const duckdbHandlers = new DuckDbSqlCompiler().vHandlers
const sqliteHandlers = new SqliteSqlCompiler().vHandlers
class MyDuckdb extends DuckDbSqlCompiler {
    override readonly vHandlers = {
        ...duckdbHandlers,
        '@stats/cov'(this: SqlCompiler, op: CovOp) {
            return f`covar_pop(${this.compileVOp(op.args.x as SqlVOp)}, ${this.compileVOp(op.args.y as SqlVOp)})`
        },
    } as VOpHandlers<SqlCompiler>
}
class MySqlite extends SqliteSqlCompiler {
    override readonly vHandlers = {
        ...sqliteHandlers,
        '@stats/cov'(this: SqlCompiler, op: CovOp) {
            // No covariance function: compile the equivalent core ops instead.
            const x = ty.vOpToVExpr(op.args.x as NumOp),
                y = ty.vOpToVExpr(op.args.y as NumOp)
            const lowered = x.mul(y).mean().sub(x.mean().mul(y.mean()))
            return this.compileVOp(lowered.toOp() as SqlVOp)
        },
    } as VOpHandlers<SqlCompiler>
}

describe('u3: all four quadrants', () => {
    it('core op × core compiler (PRQL stands in)', () => {
        expect(toPrql(readings_.derive(r => ({ x1: r.x.add(1) })))).toContain('x + 1')
    })

    it('3rd-party op × core compiler: not possible without editing the compiler', () => {
        expect(() => toPrql(query)).toThrow()
    })

    it('core op × 3rd-party compiler', () => {
        expect(
            readings_.derive(r => ({ x1: r.x.add(1) })).compile(new DuckDbSqlCompiler()).sql,
        ).toContain('"x" + 1')
    })

    it('3rd-party op × 3rd-party compiler, before the glue: type-checks, fails at runtime', () => {
        expect(() => query.compile(new DuckDbSqlCompiler())).toThrow(
            'No handler for VOp kind: @stats/cov',
        )
    })

    it('3rd-party op × 3rd-party compiler, with the glue (DuckDB)', async () => {
        expectSameRows(await run('duckdb', [readings], query.compile(new MyDuckdb())), expected)
    })

    it('3rd-party op × 3rd-party compiler, with the glue (SQLite)', async () => {
        expectSameRows(await run('sqlite', [readings], query.compile(new MySqlite())), expected)
    })

    it('kinds are plain strings; namespacing is a convention', () => {
        expect(cov(readings_.cols.x, readings_.cols.y).toOp().kind).toBe('@stats/cov')
    })
})
