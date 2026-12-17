import { describe, it, expect } from 'vitest'
import * as ty from '@tybis/core'
import { sqlPlanner, toSql } from './index.js'

const orders = ty.table('orders', {
    order_id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
})

/** The DuckDB and SQLite SQL for `rel`, which differ only in parameter markers here. */
function both(rel: ty.Relation<any, any>) {
    return { duckdb: toSql(rel, 'duckdb').sql, sqlite: toSql(rel, 'sqlite').sql }
}

describe('whole-relation agg()', () => {
    it('emits no GROUP BY', () => {
        const q = orders.agg(r => ({ n: ty.count(), total: r.amount.sum() }))
        expect(both(q)).toMatchInlineSnapshot(`
          {
            "duckdb": "SELECT COUNT(*) AS "n", SUM("amount") AS "total" FROM "orders"",
            "sqlite": "SELECT COUNT(*) AS "n", SUM("amount") AS "total" FROM "orders"",
          }
        `)
    })
})

const customers = ty.table('customers', { id: 'int64', name: 'string' })
const shipments = ty.table('shipments', { order_id: 'int64', amount: 'float64' })
const employees = ty.table('employees', { id: 'int64', name: 'string', manager_id: 'int64' })

describe('joins', () => {
    it('writes an input that both sides read as one CTE', () => {
        const paid = orders.filter(r => r.amount.gt(0))
        expect(
            toSql(paid.join(paid, (l, r) => l.customer_id.eq(r.customer_id))).sql,
        ).toMatchInlineSnapshot(
            `"WITH _cte_0 AS (SELECT * FROM "orders" WHERE "amount" > 0) SELECT "l"."order_id" AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "r"."order_id" AS "order_id_right", "r"."customer_id" AS "customer_id_right", "r"."amount" AS "amount_right" FROM _cte_0 AS "l" INNER JOIN _cte_0 AS "r" ON "l"."customer_id" = "r"."customer_id""`,
        )
    })

    it('inner join with a predicate', () => {
        const q = orders.join(customers, (o, c) => o.customer_id.eq(c.id))
        expect(both(q)).toMatchInlineSnapshot(`
          {
            "duckdb": "SELECT "l"."order_id" AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "r"."id" AS "id", "r"."name" AS "name" FROM "orders" AS "l" INNER JOIN "customers" AS "r" ON "l"."customer_id" = "r"."id"",
            "sqlite": "SELECT "l"."order_id" AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "r"."id" AS "id", "r"."name" AS "name" FROM "orders" AS "l" INNER JOIN "customers" AS "r" ON "l"."customer_id" = "r"."id"",
          }
        `)
    })

    it('left join on a shared key, with a suffixed collision', () => {
        const q = orders.join(shipments, 'order_id', { how: 'left' })
        expect(both(q)).toMatchInlineSnapshot(`
          {
            "duckdb": "SELECT "l"."order_id" AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "r"."amount" AS "amount_right" FROM "orders" AS "l" LEFT JOIN "shipments" AS "r" ON "l"."order_id" = "r"."order_id"",
            "sqlite": "SELECT "l"."order_id" AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "r"."amount" AS "amount_right" FROM "orders" AS "l" LEFT JOIN "shipments" AS "r" ON "l"."order_id" = "r"."order_id"",
          }
        `)
    })

    it('full join coalesces a shared key', () => {
        const q = orders.join(shipments, 'order_id', { how: 'full' })
        expect(toSql(q).sql).toMatchInlineSnapshot(
            `"SELECT COALESCE("l"."order_id", "r"."order_id") AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "r"."amount" AS "amount_right" FROM "orders" AS "l" FULL JOIN "shipments" AS "r" ON "l"."order_id" = "r"."order_id""`,
        )
    })

    it('right join reads a shared key from the right', () => {
        const q = orders.join(shipments, 'order_id', { how: 'right' })
        expect(toSql(q).sql).toMatchInlineSnapshot(
            `"SELECT "r"."order_id" AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "r"."amount" AS "amount_right" FROM "orders" AS "l" RIGHT JOIN "shipments" AS "r" ON "l"."order_id" = "r"."order_id""`,
        )
    })

    it('cross join', () => {
        const q = customers.crossJoin(employees)
        expect(toSql(q).sql).toMatchInlineSnapshot(
            `"SELECT "l"."id" AS "id", "l"."name" AS "name", "r"."id" AS "id_right", "r"."name" AS "name_right", "r"."manager_id" AS "manager_id" FROM "customers" AS "l" CROSS JOIN "employees" AS "r""`,
        )
    })

    it('self-join', () => {
        const q = employees.join(employees, (e, m) => e.manager_id.eq(m.id), {
            how: 'left',
            suffix: '_manager',
        })
        expect(toSql(q).sql).toMatchInlineSnapshot(
            `"SELECT "l"."id" AS "id", "l"."name" AS "name", "l"."manager_id" AS "manager_id", "r"."id" AS "id_manager", "r"."name" AS "name_manager", "r"."manager_id" AS "manager_id_manager" FROM "employees" AS "l" LEFT JOIN "employees" AS "r" ON "l"."manager_id" = "r"."id""`,
        )
    })

    it('a join input that is not a table becomes a CTE', () => {
        const big = orders.filter(r => r.amount.gt(100))
        const q = big.join(
            customers.filter(r => r.name.startsWith('A')),
            (o, c) => o.customer_id.eq(c.id),
        )
        expect(both(q)).toMatchInlineSnapshot(`
          {
            "duckdb": "WITH _cte_0 AS (SELECT * FROM "orders" WHERE "amount" > 100), _cte_1 AS (SELECT * FROM "customers" WHERE starts_with("name", $1)) SELECT "l"."order_id" AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "r"."id" AS "id", "r"."name" AS "name" FROM _cte_0 AS "l" INNER JOIN _cte_1 AS "r" ON "l"."customer_id" = "r"."id"",
            "sqlite": "WITH _cte_0 AS (SELECT * FROM "orders" WHERE "amount" > 100), _cte_1 AS (SELECT * FROM "customers" WHERE substr("name", 1, length(?)) = ?) SELECT "l"."order_id" AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "r"."id" AS "id", "r"."name" AS "name" FROM _cte_0 AS "l" INNER JOIN _cte_1 AS "r" ON "l"."customer_id" = "r"."id"",
          }
        `)
    })

    it('ops after a join read its output names from a CTE', () => {
        const q = orders
            .join(shipments, (o, s) => o.order_id.eq(s.order_id))
            .filter(r => r.amount_right.gt(r.amount))
            .sort({ order_id: 'asc' })
        expect(toSql(q).sql).toMatchInlineSnapshot(
            `"WITH _cte_0 AS (SELECT "l"."order_id" AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "r"."order_id" AS "order_id_right", "r"."amount" AS "amount_right" FROM "orders" AS "l" INNER JOIN "shipments" AS "r" ON "l"."order_id" = "r"."order_id") SELECT * FROM _cte_0 WHERE "amount_right" > "amount" ORDER BY "order_id""`,
        )
    })

    it('a join of a join', () => {
        const q = orders
            .join(customers, (o, c) => o.customer_id.eq(c.id))
            .join(shipments, 'order_id', { how: 'left' })
        expect(toSql(q).sql).toMatchInlineSnapshot(
            `"WITH _cte_0 AS (SELECT "l"."order_id" AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "r"."id" AS "id", "r"."name" AS "name" FROM "orders" AS "l" INNER JOIN "customers" AS "r" ON "l"."customer_id" = "r"."id") SELECT "l"."order_id" AS "order_id", "l"."customer_id" AS "customer_id", "l"."amount" AS "amount", "l"."id" AS "id", "l"."name" AS "name", "r"."amount" AS "amount_right" FROM _cte_0 AS "l" LEFT JOIN "shipments" AS "r" ON "l"."order_id" = "r"."order_id""`,
        )
    })

    it('semi join compiles to EXISTS', () => {
        const q = customers
            .semiJoin(orders, (c, o) => c.id.eq(o.customer_id))
            .filter(r => r.name.eq('Ann'))
        expect(both(q)).toMatchInlineSnapshot(`
          {
            "duckdb": "SELECT * FROM "customers" AS "l" WHERE (EXISTS (SELECT 1 FROM "orders" AS "r" WHERE "l"."id" = "r"."customer_id")) AND ("name" = $1)",
            "sqlite": "SELECT * FROM "customers" AS "l" WHERE (EXISTS (SELECT 1 FROM "orders" AS "r" WHERE "l"."id" = "r"."customer_id")) AND ("name" = ?)",
          }
        `)
    })

    it('anti join compiles to NOT EXISTS', () => {
        const q = customers.antiJoin(orders, (c, o) => c.id.eq(o.customer_id))
        expect(toSql(q).sql).toMatchInlineSnapshot(
            `"SELECT * FROM "customers" AS "l" WHERE NOT EXISTS (SELECT 1 FROM "orders" AS "r" WHERE "l"."id" = "r"."customer_id")"`,
        )
    })
})

/** The kinds of the nodes in `root`, including those inside subqueries. */
function kindsIn(root: ty.Node): Set<string> {
    const kinds = new Set<string>()
    const stack = [root]
    while (stack.length > 0) {
        const n = stack.pop()!
        kinds.add(n.kind)
        stack.push(...ty.childNodes(n))
    }
    return kinds
}

describe('subqueries', () => {
    it('the planner turns the relation inside each subquery into a SELECT', () => {
        const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
        const ids = customers.filter(c => c.name.startsWith('A')).select({ id: true })
        const q = orders.filter(r => r.amount.gt(avg).and(r.customer_id.isIn(ids)))
        const kinds = kindsIn(sqlPlanner.lower(q._op))
        expect(kinds).toContain('scalar_subquery')
        expect(kinds).toContain('in_subquery')
        const unplanned = sqlPlanner.kinds.filter(k => kinds.has(k))
        expect(unplanned).toEqual([])
    })

    it('a scalar subquery compiles to a parenthesized SELECT', () => {
        const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
        const q = orders.filter(r => r.amount.gt(avg)).derive(r => ({ above: r.amount.sub(avg) }))
        expect(both(q)).toMatchInlineSnapshot(`
          {
            "duckdb": "SELECT *, ("amount" - (SELECT AVG("amount") AS "avg" FROM "orders")) AS "above" FROM "orders" WHERE "amount" > (SELECT AVG("amount") AS "avg" FROM "orders")",
            "sqlite": "SELECT *, ("amount" - (SELECT AVG("amount") AS "avg" FROM "orders")) AS "above" FROM "orders" WHERE "amount" > (SELECT AVG("amount") AS "avg" FROM "orders")",
          }
        `)
    })

    it('a scalar subquery keeps its own CTEs and params', () => {
        const top = orders
            .filter(r => r.amount.gt(10))
            .groupBy({ customer_id: true })
            .agg(r => ({ total: r.amount.sum() }))
            .sort(r => r.total.desc())
            .take(1)
            .select({ customer_id: true })
            .asScalar()
        const q = customers.filter(r => r.id.eq(top).and(r.name.eq('x')))
        expect(both(q)).toMatchInlineSnapshot(`
          {
            "duckdb": "SELECT * FROM "customers" WHERE ("id" = (WITH _cte_0 AS (SELECT "customer_id", SUM("amount") AS "total" FROM "orders" WHERE "amount" > 10 GROUP BY "customer_id" ORDER BY "total" DESC LIMIT 1) SELECT "customer_id" FROM _cte_0)) AND ("name" = $1)",
            "sqlite": "SELECT * FROM "customers" WHERE ("id" = (WITH _cte_0 AS (SELECT "customer_id", SUM("amount") AS "total" FROM "orders" WHERE "amount" > 10 GROUP BY "customer_id" ORDER BY "total" DESC LIMIT 1) SELECT "customer_id" FROM _cte_0)) AND ("name" = ?)",
          }
        `)
    })

    it('isIn compiles to IN (subquery)', () => {
        const q = orders.filter(r =>
            r.customer_id.isIn(customers.filter(c => c.name.startsWith('A')).select({ id: true })),
        )
        expect(both(q)).toMatchInlineSnapshot(`
          {
            "duckdb": "SELECT * FROM "orders" WHERE "customer_id" IN (SELECT "id" FROM "customers" WHERE starts_with("name", $1))",
            "sqlite": "SELECT * FROM "orders" WHERE "customer_id" IN (SELECT "id" FROM "customers" WHERE substr("name", 1, length(?)) = ?)",
          }
        `)
    })
})

describe('isIn([...values]) with a scalar subquery in the list', () => {
    it('the planner turns the subquery into a SELECT inside the IN list', () => {
        const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
        const q = orders.filter(r => r.amount.isIn([avg, 0]))
        expect(both(q)).toMatchInlineSnapshot(`
          {
            "duckdb": "SELECT * FROM "orders" WHERE "amount" IN ((SELECT AVG("amount") AS "avg" FROM "orders"), 0)",
            "sqlite": "SELECT * FROM "orders" WHERE "amount" IN ((SELECT AVG("amount") AS "avg" FROM "orders"), 0)",
          }
        `)
    })
})

describe('window functions', () => {
    const events = ty.table('events', {
        customer_id: 'int64',
        amount: 'float64',
        placed_at: 'timestamp',
    })

    it('ranking and windowed aggregates in derive', () => {
        const q = events.derive(r => ({
            rn: ty.rowNumber().over({ groupBy: r.customer_id, sortBy: r.placed_at }),
            rk: ty.rank().over({ sortBy: r.amount.desc() }),
            dr: ty
                .denseRank()
                .over({ sortBy: [r.amount.desc(), r.placed_at.asc({ nulls: 'last' })] }),
            total: r.amount.sum().over({ groupBy: r.customer_id }),
            running: r.amount.sum().over({ groupBy: r.customer_id, sortBy: r.placed_at }),
            n: ty.count().over(),
        }))
        expect(both(q)).toMatchInlineSnapshot(`
          {
            "duckdb": "SELECT *, ROW_NUMBER() OVER (PARTITION BY "customer_id" ORDER BY "placed_at") AS "rn", RANK() OVER (ORDER BY "amount" DESC) AS "rk", DENSE_RANK() OVER (ORDER BY "amount" DESC, "placed_at" NULLS LAST) AS "dr", SUM("amount") OVER (PARTITION BY "customer_id") AS "total", SUM("amount") OVER (PARTITION BY "customer_id" ORDER BY "placed_at") AS "running", COUNT(*) OVER () AS "n" FROM "events"",
            "sqlite": "SELECT *, ROW_NUMBER() OVER (PARTITION BY "customer_id" ORDER BY "placed_at" NULLS LAST) AS "rn", RANK() OVER (ORDER BY "amount" DESC) AS "rk", DENSE_RANK() OVER (ORDER BY "amount" DESC, "placed_at" NULLS LAST) AS "dr", SUM("amount") OVER (PARTITION BY "customer_id") AS "total", SUM("amount") OVER (PARTITION BY "customer_id" ORDER BY "placed_at" NULLS LAST) AS "running", COUNT(*) OVER () AS "n" FROM "events"",
          }
        `)
    })

    it('a window inside an expression in select', () => {
        const q = events.select(r => ({
            share: r.amount.div(r.amount.sum().over({ groupBy: r.customer_id })),
        }))
        expect(both(q).duckdb).toMatchInlineSnapshot(
            `"SELECT ("amount" / SUM("amount") OVER (PARTITION BY "customer_id")) AS "share" FROM "events""`,
        )
    })

    it('filtering on a window value reads it from a CTE (top N per group)', () => {
        const q = events
            .derive(r => ({
                rn: ty.rowNumber().over({ groupBy: r.customer_id, sortBy: r.amount.desc() }),
            }))
            .filter(r => r.rn.le(2))
        expect(both(q).duckdb).toMatchInlineSnapshot(
            `"WITH _cte_0 AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY "customer_id" ORDER BY "amount" DESC) AS "rn" FROM "events") SELECT * FROM _cte_0 WHERE "rn" <= 2"`,
        )
    })

    it('a filter after a window derive does not change the rows the window saw', () => {
        const q = events
            .derive(r => ({ total: r.amount.sum().over() }))
            .filter(r => r.amount.gt(10))
        expect(both(q).duckdb).toMatchInlineSnapshot(
            `"WITH _cte_0 AS (SELECT *, SUM("amount") OVER () AS "total" FROM "events") SELECT * FROM _cte_0 WHERE "amount" > 10"`,
        )
    })

    it('a filter before a window derive shares its SELECT', () => {
        const q = events
            .filter(r => r.amount.gt(10))
            .derive(r => ({ total: r.amount.sum().over() }))
        expect(both(q).duckdb).toMatchInlineSnapshot(
            `"SELECT *, SUM("amount") OVER () AS "total" FROM "events" WHERE "amount" > 10"`,
        )
    })

    it('a window after take() sees only the taken rows', () => {
        const q = events.take(5).derive(r => ({ total: r.amount.sum().over() }))
        expect(both(q).duckdb).toMatchInlineSnapshot(
            `"WITH _cte_0 AS (SELECT * FROM "events" LIMIT 5) SELECT *, SUM("amount") OVER () AS "total" FROM _cte_0"`,
        )
    })

    it('a window over an aggregated relation', () => {
        const q = events
            .groupBy({ customer_id: true })
            .agg(r => ({ spent: r.amount.sum() }))
            .derive(r => ({ rk: ty.rank().over({ sortBy: r.spent.desc() }) }))
        expect(both(q).duckdb).toMatchInlineSnapshot(
            `"WITH _cte_0 AS (SELECT "customer_id", SUM("amount") AS "spent" FROM "events" GROUP BY "customer_id") SELECT *, RANK() OVER (ORDER BY "spent" DESC) AS "rk" FROM _cte_0"`,
        )
    })
})
