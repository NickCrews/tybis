import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { CUTOFF, events, expected } from '../../use-cases/u2-dialect-gating/fixtures.js'
import { col, count, lit, table, type ReqOf } from './lib/core.js'
import { duckdb, sqlite, toSql } from './lib/sql.js'
import { expectTypeOf } from 'expect-type'

export const meta: UseCaseMeta = { status: 'full' }

const at = col('at', 'timestamp')
const id = col('id', 'int')
const zero = lit(0, 'int')

// The timestamp comparison sits 17 levels below the root.
const predicate = at
    .gt(lit(CUTOFF, 'timestamp'))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))
    .and(id.gt(zero))

const query = table(events.name, events.schema)
    .filter(() => predicate)
    .groupBy('kind')
    .agg(() => ({ n: count() }))

describe('u2: dialect gating', () => {
    it('runs on DuckDB', async () => {
        expectSameRows(await run('duckdb', [events], toSql(query, duckdb)), expected)
    })

    it('rejects the query for SQLite, statically and at runtime', () => {
        // @ts-expect-error — sqlite cannot compile: dtype:timestamp
        expect(() => toSql(query, sqlite)).toThrow('sqlite cannot compile: dtype:timestamp')
    })

    it('rejects the deep predicate on its own, whatever the depth', () => {
        // The summary is flat however deep the tree is.
        type Req = ReqOf<typeof predicate>
        //   ^?
        expectTypeOf<Req>().toEqualTypeOf<
            'col' | 'lit' | 'gt' | 'and' | 'dtype:timestamp' | 'dtype:int' | 'dtype:boolean'
        >()
        // @ts-expect-error — sqlite cannot compile: dtype:timestamp
        expect(() => toSql(predicate, sqlite)).toThrow('sqlite cannot compile: dtype:timestamp')
    })
})
