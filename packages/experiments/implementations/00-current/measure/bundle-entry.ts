// m2: the u1 query compiled for DuckDB.
import * as ty from 'tybis'
import { DuckDbSqlCompiler } from 'tybis-sql-compiler'

const orders = ty.table('orders', { customer: 'string', amount: 'float64', is_paid: 'boolean' })
const query = orders
    .filter(r => r.is_paid.and(r.amount.gt(50)))
    .derive(r => ({ customer_upper: r.customer.upper(), amount_with_tax: r.amount.mul(1.1) }))
    .groupBy({ customer_upper: true })
    .agg(r => ({ n: ty.count(), total: r.amount_with_tax.sum() }))

export default query.compile(new DuckDbSqlCompiler())
