import { describe, expect, it } from 'vitest'
import * as ty from 'tybis'
import { DuckDbSqlCompiler, SqliteSqlCompiler } from 'tybis-sql-compiler'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { CUTOFF, events, expected } from '../../use-cases/u2-dialect-gating/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'unsupported',
    notes:
        'SQLite declares `dtype:timestamp` like the other dialects, so nothing stops a timestamp comparison from ' +
        'compiling for SQLite, ' +
        'statically or at runtime. There it compares a TEXT column with an ISO string parameter. ' +
        'With these fixtures the string order happens to match the time order.',
}

const events_ = ty.table(events.name, tybisSchema(events.schema))
const cutoff = new Date(`${CUTOFF}Z`)
const query = events_
    .filter(r => {
        let p: ty.VExpr<ty.DTBoolean, 'columnar'> = r.at.gt(cutoff)
        for (let i = 0; i < 16; i++) p = p.and(r.id.gt(0))
        return p
    })
    .groupBy({ kind: true })
    .agg(() => ({ n: ty.count() }))

describe('u2: dialect gating', () => {
    it('runs on DuckDB', async () => {
        expectSameRows(
            await run('duckdb', [events], query.compile(new DuckDbSqlCompiler())),
            expected,
        )
    })

    it('compiles for SQLite without complaint, comparing strings', () => {
        const compiled = query.compile(new SqliteSqlCompiler())
        expect(compiled.params).toContain('2026-01-01T00:00:00.000Z')
    })
})
