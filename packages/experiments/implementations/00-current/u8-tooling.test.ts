import { describe, expect, it } from 'vitest'
import {
    DuckDbSqlCompiler,
    SqliteSqlCompiler,
    f,
    type SqlCompiler,
    type SqlVOp,
    type VOpHandlers,
} from 'tybis-sql-compiler'
import { type UseCaseMeta } from '../../harness/index.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        "A compiler's handler record can be listed at runtime. Every SQL dialect has the same static op set (`SqlVOp`), " +
        'trees do not expose their op kinds as a type, `supports()` means try and catch, and ops carry no metadata.',
}

const duckdbHandlers = new DuckDbSqlCompiler().vHandlers
class MyDuckdb extends DuckDbSqlCompiler {
    override readonly vHandlers = {
        ...duckdbHandlers,
        '@stats/cov': () => f`covar_pop(x, y)`,
    } as VOpHandlers<SqlCompiler>
}

describe('u8: tooling', () => {
    it('lists the ops a compiler supports at runtime', () => {
        expect(Object.keys(new DuckDbSqlCompiler().vHandlers)).toContain('upper')
        expect(Object.keys(new MyDuckdb().vHandlers)).toContain('@stats/cov')
    })

    it('has one static op set for every dialect', () => {
        type Supported = SqlVOp['kind']
        //   ^?
        const sqliteKinds = Object.keys(new SqliteSqlCompiler().vHandlers).sort()
        const duckdbKinds = Object.keys(new DuckDbSqlCompiler().vHandlers).sort()
        expect(sqliteKinds).toEqual(duckdbKinds)
        const kinds: Supported[] = ['upper', 'timestamp_literal']
        expect(kinds).toHaveLength(2)
    })
})
