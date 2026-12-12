// m2: the u1 query compiled for DuckDB.
import { count, lit, table } from '../lib/core.js'
import { duckdb, toSql } from '../lib/sql.js'

const orders = table('orders', { customer: 'string', amount: 'float', is_paid: 'boolean' })
const query = orders
    .filter(r => r.is_paid.and(r.amount.gt(lit(50, 'float'))))
    .derive(r => ({
        customer_upper: r.customer.upper(),
        amount_with_tax: r.amount.mul(lit(1.1, 'float')),
    }))
    .groupBy('customer_upper')
    .agg(r => ({ n: count(), total: r.amount_with_tax.sum() }))

export default toSql(query, duckdb)
