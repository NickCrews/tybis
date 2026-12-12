import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, invoices, MIN_NET } from '../../use-cases/u10-nullability/fixtures.js'
import {
    defineOp,
    extend,
    lit,
    table,
    wrap,
    type AnyExpr,
    type Built,
    type DataShape,
    type DSOf,
    type DTOf,
    type NoParams,
    type NullOf,
    type NumIn,
} from './lib/core.js'
import { duckdb, sql, sqlf, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = { status: 'full' }

// --- @stats: a 3rd-party package ---------------------------------------------

/** Op definition of `abs`. Its type rule says nothing about nulls. */
const Abs = defineOp({
    kind: '@stats/abs',
    slots: { x: 'numeric' },
    type: ({ x }, _p: NoParams) => ({ dtype: x.dtype, dshape: x.dshape }),
})
const abs = <X extends NumIn>(x: X): Built<'@stats/abs', DTOf<X>, DSOf<X>, X> =>
    wrap(Abs.make({ x: x.node }, {})) as any
const withAbs = (c: typeof duckdb) =>
    extend(c, { name: c.name, rules: [sql.on(Abs, (op, k) => sqlf`abs(${k.compile(op.args.x)})`)] })

// --- end-user code -----------------------------------------------------------

const src = table(invoices.name, { invoice_id: 'int', amount: 'float', discount: 'float?' })
const query = src
    .derive(r => ({
        net: r.amount.sub(r.discount.coalesce(lit(0, 'float'))),
        raw: r.amount.sub(r.discount),
    }))
    .filter(r => r.net.gt(lit(MIN_NET, 'float')))

/** Requires a value that cannot be null. */
const score = (x: AnyExpr<'float', DataShape, false>) => x

describe('u10: nullable columns and null propagation', () => {
    it('declares nullability in the schema and on columns', () => {
        expectTypeOf<NullOf<typeof src.cols.discount>>().toEqualTypeOf<true>()
        expectTypeOf<NullOf<typeof src.cols.amount>>().toEqualTypeOf<false>()
        expect(src.cols.discount.node.nullable).toBe(true)
    })

    it('propagates nulls through ops', () => {
        const { amount, discount } = src.cols
        expectTypeOf<NullOf<ReturnType<typeof amount.sub<typeof discount>>>>().toEqualTypeOf<true>()
        const taxed = amount.mul(lit(1.1, 'float'))
        expectTypeOf<NullOf<typeof taxed>>().toEqualTypeOf<false>()
        expect(amount.sub(discount).node.nullable).toBe(true)
        expect(taxed.node.nullable).toBe(false)
    })

    it('records nullability in the derived schema', () => {
        type S = typeof query.node.schema
        //   ^?
        expectTypeOf<S>().toEqualTypeOf<{
            readonly invoice_id: 'int'
            readonly amount: 'float'
            readonly discount: 'float?'
            net: 'float'
            raw: 'float?'
        }>()
        expect(query.node.schema).toEqual({
            invoice_id: 'int',
            amount: 'float',
            discount: 'float?',
            net: 'float',
            raw: 'float?',
        })
    })

    it('narrows with coalesce', () => {
        const filled = src.cols.discount.coalesce(lit(0, 'float'))
        expectTypeOf<NullOf<typeof filled>>().toEqualTypeOf<false>()
        expect(filled.node.nullable).toBe(false)
    })

    it('rejects a nullable argument where a non-null one is required', () => {
        query.derive(r => ({ s: score(r.net) }))
        // @ts-expect-error — `discount` can be null
        query.derive(r => ({ s: score(r.discount) }))
    })

    it('runs on DuckDB and SQLite', async () => {
        expectSameRows(await run('duckdb', [invoices], toSql(query, duckdb)), expected)
        expectSameRows(await run('sqlite', [invoices], toSql(query, sqlite)), expected)
    })

    it('propagates nulls through a 3rd-party op by default', async () => {
        const { amount, discount } = src.cols
        expectTypeOf<NullOf<ReturnType<typeof abs<typeof discount>>>>().toEqualTypeOf<true>()
        expectTypeOf<NullOf<ReturnType<typeof abs<typeof amount>>>>().toEqualTypeOf<false>()
        expect(abs(discount).node.nullable).toBe(true)
        expect(abs(amount).node.nullable).toBe(false)
        const q = src.derive(r => ({ d: abs(r.discount) }))
        const rows = await run('duckdb', [invoices], toSql(q, withAbs(duckdb)))
        expect(rows.filter(r => r['d'] === null)).toHaveLength(2)
    })
})
