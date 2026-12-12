import type { TableFixture } from '../../harness/index.js'

/** `discount` is nullable; the other columns are not. */
export const invoices = {
    name: 'invoices',
    schema: { invoice_id: 'int', amount: 'float', discount: 'float' },
    rows: [
        { invoice_id: 1, amount: 100, discount: 10 },
        { invoice_id: 2, amount: 80, discount: null },
        { invoice_id: 3, amount: 40, discount: 5 },
        { invoice_id: 4, amount: 60, discount: null },
        { invoice_id: 5, amount: 55, discount: 20 },
    ],
} as const satisfies TableFixture

export const NULLABLE_COLUMNS = ['discount'] as const
export const MIN_NET = 50

/** Rows with `net = amount - coalesce(discount, 0)` above `MIN_NET`, plus `raw = amount - discount`. */
export const expected = invoices.rows
    .map(r => ({
        ...r,
        net: r.amount - (r.discount ?? 0),
        raw: r.discount === null ? null : r.amount - r.discount,
    }))
    .filter(r => r.net > MIN_NET)
