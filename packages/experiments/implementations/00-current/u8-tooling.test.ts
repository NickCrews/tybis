import { describe, expect, it } from 'vitest'
import {
    DuckDbSqlCompiler,
    SqliteSqlCompiler,
    f,
    type SqlCompiler,
    type SqlVOp,
    type VOpHandlers,
} from 'tybis-sql-compiler'
import * as ty from 'tybis'
import { type UseCaseMeta } from '../../harness/index.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        "A compiler's handler record can be listed at runtime, and a tree's op kinds and dtypes are a type (`ReqOf`). " +
        'Every SQL dialect declares the same static token set (`SqlSupported`), `supports()` means try and catch, ' +
        'and ops carry no metadata.',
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

    it("exposes a tree's tokens as a type", () => {
        const t = ty.table('t', { s: 'string' }).filter(r => r.s.upper().eq('A'))
        type Tokens = ty.ReqOf<typeof t>
        const upper: Tokens = 'upper'
        // @ts-expect-error — the tree has no `take`
        const take: Tokens = 'take'
        expect([upper, take]).toHaveLength(2)
    })
})
