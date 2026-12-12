import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { CUTOFF, events, expected } from '../../use-cases/u2-dialect-gating/fixtures.js'
import { and, Col, count, filter, groupAgg, gt, lit, table } from './lib/core.js'
import { duckdb, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = { status: 'full' }

const at = new Col('at', 'timestamp')
const id = new Col('id', 'int')
const zero = lit(0, 'int')

// The timestamp comparison sits 17 levels below the root.
const p0 = gt(at, lit(CUTOFF, 'timestamp'))
const p1 = and(p0, gt(id, zero)),
    p2 = and(p1, gt(id, zero)),
    p3 = and(p2, gt(id, zero)),
    p4 = and(p3, gt(id, zero))
const p5 = and(p4, gt(id, zero)),
    p6 = and(p5, gt(id, zero)),
    p7 = and(p6, gt(id, zero)),
    p8 = and(p7, gt(id, zero))
const p9 = and(p8, gt(id, zero)),
    p10 = and(p9, gt(id, zero)),
    p11 = and(p10, gt(id, zero)),
    p12 = and(p11, gt(id, zero))
const p13 = and(p12, gt(id, zero)),
    p14 = and(p13, gt(id, zero)),
    p15 = and(p14, gt(id, zero)),
    predicate = and(p15, gt(id, zero))
//  ^?

const query = groupAgg(
    filter(table(events.name, events.schema), () => predicate),
    ['kind'],
    () => ({ n: count() }),
)

const message = /compiler has no handler for kind 'col:timestamp'/

describe('u2: dialect gating', () => {
    it('runs on DuckDB', async () => {
        expectSameRows(await run('duckdb', [events], toSql(query, duckdb)), expected)
    })

    it('rejects the query for SQLite, statically and at runtime', () => {
        // @ts-expect-error — SQLite has no handler for the timestamp kinds
        expect(() => toSql(query, sqlite)).toThrow(message)
    })

    it('rejects the deep predicate on its own', () => {
        // @ts-expect-error — the kind set is flat, so depth does not matter
        expect(() => sqlite.compile(predicate)).toThrow(message)
    })
})
