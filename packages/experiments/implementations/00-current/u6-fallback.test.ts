import { describe, expect, it } from 'vitest'
import * as ty from 'tybis'
import {
    DuckDbSqlCompiler,
    f,
    SqliteSqlCompiler,
    type SqlCompiler,
    type SqlVOp,
    type VOpHandlers,
} from 'tybis-sql-compiler'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, readings } from '../../use-cases/u6-fallback/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'A compiler subclass can branch on its version and call a lowering @stats exports. ' +
        'Adopting it means a subclass per dialect with casts, and nothing is checked statically: the unadopted query type-checks.',
}

// --- @stats ---
type F64 = ty.DTFloat<64>
const VarPop = ty.defineVOp({
    kind: '@stats/var_pop',
    type: (_args: { x: ty.IVOp<F64> }) => ({ dtype: ty.dtype('float64'), dshape: 'scalar' }),
})
type VarPopOp = ty.NodeOf<typeof VarPop>
const varPop = (x: ty.IVExpr<F64>) =>
    ty.vOpToVExpr(VarPop.make({ x: x.toOp() }, {}) as ty.IVOp<F64, 'scalar'>)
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
const duckdbHandlers = new DuckDbSqlCompiler().vHandlers
class MyDuckdb extends DuckDbSqlCompiler {
    constructor(readonly version: number) {
        super()
    }
    override readonly vHandlers = {
        ...duckdbHandlers,
        '@stats/var_pop'(this: MyDuckdb, op: VarPopOp) {
            return this.version >= 1
                ? f`var_pop(${this.compileVOp(op.args.x as SqlVOp)})`
                : this.compileVOp(lowerVarPop(op) as SqlVOp)
        },
    } as VOpHandlers<SqlCompiler>
}
const sqliteHandlers = new SqliteSqlCompiler().vHandlers
class MySqlite extends SqliteSqlCompiler {
    override readonly vHandlers = {
        ...sqliteHandlers,
        '@stats/var_pop'(this: SqlCompiler, op: VarPopOp) {
            return this.compileVOp(lowerVarPop(op) as SqlVOp)
        },
    } as VOpHandlers<SqlCompiler>
}

describe('u6: native implementation with a portable fallback', () => {
    it('uses var_pop on DuckDB 1.1', async () => {
        const q = query.compile(new MyDuckdb(1.1))
        expect(q.sql).toContain('var_pop(')
        expectSameRows(await run('duckdb', [readings], q), expected)
    })

    it('falls back to the lowering on DuckDB 0.8', async () => {
        const q = query.compile(new MyDuckdb(0.8))
        expect(q.sql).not.toContain('var_pop')
        expectSameRows(await run('duckdb', [readings], q), expected)
    })

    it('uses the lowering on SQLite', async () => {
        const q = query.compile(new MySqlite())
        expectSameRows(await run('sqlite', [readings], q), expected)
    })

    it('type-checks the query on a compiler that cannot compile it', () => {
        expect(() => query.compile(new SqliteSqlCompiler())).toThrow(
            'No handler for VOp kind: @stats/var_pop',
        )
    })
})
