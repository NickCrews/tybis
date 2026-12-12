// m2: the u1 query compiled for DuckDB.
import {
    and,
    compile,
    count,
    derive,
    filter,
    groupAgg,
    gt,
    lit,
    mul,
    sum,
    table,
    upper,
} from '../lib/core.js'
import { finalize, SQL_RULES } from '../lib/sql.js'

const orders = table('orders', { customer: 'string', amount: 'float', is_paid: 'boolean' } as const)
const paid = filter(orders, c => and(c.is_paid, gt(c.amount, lit(50, 'float'))))
const withTax = derive(paid, c => ({
    customer_upper: upper(c.customer),
    amount_with_tax: mul(c.amount, lit(1.1, 'float')),
}))
const query = groupAgg(withTax, ['customer_upper'], c => ({
    n: count(),
    total: sum(c.amount_with_tax),
}))

const target = { dialect: 'duckdb' } as const
export default finalize(compile(query, target, SQL_RULES), target)
