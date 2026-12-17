import { describe, it, expect } from 'vitest'
import * as ty from '@tybis/core'
import { duckdbSql } from './dialects/duckdb.js'
import { postgresSql } from './dialects/postgres.js'
import { mysqlSql } from './dialects/mysql.js'
import { sqliteSql } from './dialects/sqlite.js'
import { sqlKit } from './compiler.js'
import { f } from './types.js'
import { toSql } from './index.js'

const t = ty.table('users', {
    id: 'int32',
    name: 'string',
    bio: 'string',
    created: 'timestamp',
})

describe('Placeholder style', () => {
    const q = t.filter(r => r.name.eq('alice'))
    it('DuckDB uses $N', () => {
        expect(q.compile(duckdbSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "alice",
            ],
            "sql": "SELECT * FROM "users" WHERE "name" = $1",
          }
        `)
    })
    it('Postgres uses $N', () => {
        expect(q.compile(postgresSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "alice",
            ],
            "sql": "SELECT * FROM "users" WHERE "name" = $1",
          }
        `)
    })
    it('MySQL uses ?', () => {
        expect(q.compile(mysqlSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "alice",
            ],
            "sql": "SELECT * FROM \`users\` WHERE \`name\` = ?",
          }
        `)
    })
    it('SQLite uses ?', () => {
        expect(q.compile(sqliteSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "alice",
            ],
            "sql": "SELECT * FROM "users" WHERE "name" = ?",
          }
        `)
    })
})

describe('div() of two ints divides as floats', () => {
    const q = t.select(r => ({ ratio: r.id.div(r.id) }))
    it('casts the left operand on every dialect but DuckDB', () => {
        const dialects = {
            duckdb: duckdbSql,
            postgres: postgresSql,
            mysql: mysqlSql,
            sqlite: sqliteSql,
        }
        expect(Object.fromEntries(Object.entries(dialects).map(([n, d]) => [n, q.compile(d).sql])))
            .toMatchInlineSnapshot(`
          {
            "duckdb": "SELECT ("id" / "id") AS "ratio" FROM "users"",
            "mysql": "SELECT (CAST(\`id\` AS DOUBLE) / \`id\`) AS \`ratio\` FROM \`users\`",
            "postgres": "SELECT (CAST("id" AS DOUBLE PRECISION) / "id") AS "ratio" FROM "users"",
            "sqlite": "SELECT (CAST("id" AS REAL) / "id") AS "ratio" FROM "users"",
          }
        `)
    })
})

describe('countDistinct()', () => {
    it('compiles to COUNT(DISTINCT x) in a group-by on every dialect', () => {
        const q = t.groupBy({ name: true }).agg(r => ({ n: r.bio.countDistinct() }))
        for (const dialect of [duckdbSql, postgresSql, mysqlSql, sqliteSql]) {
            expect(q.compile(dialect).sql).toContain('COUNT(DISTINCT ')
        }
    })

    it('compiles under a window on DuckDB', () => {
        const q = t.derive(r => ({ n: r.bio.countDistinct().over({ groupBy: r.name }) }))
        expect(q.compile(duckdbSql).sql).toMatchInlineSnapshot(
            `"SELECT *, COUNT(DISTINCT "bio") OVER (PARTITION BY "name") AS "n" FROM "users""`,
        )
    })

    it('throws under a window on Postgres, MySQL and SQLite, which reject DISTINCT there', () => {
        const q = t.derive(r => ({ n: r.bio.countDistinct().over({ groupBy: r.name }) }))
        expect(() => q.compile(postgresSql)).toThrow(
            'postgres cannot compile: countDistinct() under a window',
        )
        expect(() => q.compile(mysqlSql)).toThrow(
            'mysql cannot compile: countDistinct() under a window',
        )
        expect(() => q.compile(sqliteSql)).toThrow(
            'sqlite cannot compile: countDistinct() under a window',
        )
    })

    it('leaves other aggregates under a window alone', () => {
        const q = t.derive(r => ({ n: r.bio.count().over({ groupBy: r.name }) }))
        expect(q.compile(postgresSql).sql).toContain('COUNT("bio") OVER (PARTITION BY "name")')
    })
})

describe('contains() — per-dialect functions', () => {
    const q = t.filter(r => r.bio.contains('hello'))
    it('DuckDB → contains()', () => {
        expect(q.compile(duckdbSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "hello",
            ],
            "sql": "SELECT * FROM "users" WHERE contains("bio", $1)",
          }
        `)
    })
    it('Postgres → strpos() > 0', () => {
        expect(q.compile(postgresSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "hello",
            ],
            "sql": "SELECT * FROM "users" WHERE strpos("bio", $1) > 0",
          }
        `)
    })
    it('MySQL → LOCATE() > 0', () => {
        expect(q.compile(mysqlSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "hello",
            ],
            "sql": "SELECT * FROM \`users\` WHERE LOCATE(?, \`bio\`) > 0",
          }
        `)
    })
    it('SQLite → instr() > 0', () => {
        expect(q.compile(sqliteSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "hello",
            ],
            "sql": "SELECT * FROM "users" WHERE instr("bio", ?) > 0",
          }
        `)
    })
})

describe('sort keys put nulls last unless told otherwise', () => {
    const dialects = {
        duckdb: duckdbSql,
        postgres: postgresSql,
        mysql: mysqlSql,
        sqlite: sqliteSql,
    }
    const orderBy = (q: ty.Relation<any, any>) =>
        Object.fromEntries(
            Object.entries(dialects).map(([name, d]) => [
                name,
                q.compile(d).sql.replace(/^.* ORDER BY /, ''),
            ]),
        )

    it('asc, default', () => {
        expect(orderBy(t.sort({ name: 'asc' }))).toMatchInlineSnapshot(`
          {
            "duckdb": ""name"",
            "mysql": "\`name\` IS NULL, \`name\`",
            "postgres": ""name"",
            "sqlite": ""name" NULLS LAST",
          }
        `)
    })
    it('desc, default', () => {
        expect(orderBy(t.sort({ name: 'desc' }))).toMatchInlineSnapshot(`
          {
            "duckdb": ""name" DESC",
            "mysql": "\`name\` DESC",
            "postgres": ""name" DESC NULLS LAST",
            "sqlite": ""name" DESC",
          }
        `)
    })
    it('asc, nulls first', () => {
        expect(orderBy(t.sort(r => r.name.asc({ nulls: 'first' })))).toMatchInlineSnapshot(`
          {
            "duckdb": ""name" NULLS FIRST",
            "mysql": "\`name\`",
            "postgres": ""name" NULLS FIRST",
            "sqlite": ""name" NULLS FIRST",
          }
        `)
    })
    it('desc, nulls first', () => {
        expect(orderBy(t.sort(r => r.name.desc({ nulls: 'first' })))).toMatchInlineSnapshot(`
          {
            "duckdb": ""name" DESC NULLS FIRST",
            "mysql": "\`name\` IS NOT NULL, \`name\` DESC",
            "postgres": ""name" DESC NULLS FIRST",
            "sqlite": ""name" DESC NULLS FIRST",
          }
        `)
    })
    it('asc, nulls last', () => {
        expect(orderBy(t.sort(r => r.name.asc({ nulls: 'last' })))).toMatchInlineSnapshot(`
          {
            "duckdb": ""name" NULLS LAST",
            "mysql": "\`name\` IS NULL, \`name\`",
            "postgres": ""name" NULLS LAST",
            "sqlite": ""name" NULLS LAST",
          }
        `)
    })
})

describe('starts_with() — per-dialect functions', () => {
    const q = t.filter(r => r.name.startsWith('al'))
    it('DuckDB → starts_with()', () => {
        expect(q.compile(duckdbSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "al",
            ],
            "sql": "SELECT * FROM "users" WHERE starts_with("name", $1)",
          }
        `)
    })
    it('Postgres → starts_with()', () => {
        expect(q.compile(postgresSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "al",
            ],
            "sql": "SELECT * FROM "users" WHERE starts_with("name", $1)",
          }
        `)
    })
    it('MySQL → LEFT/CHAR_LENGTH form', () => {
        expect(q.compile(mysqlSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "al",
              "al",
            ],
            "sql": "SELECT * FROM \`users\` WHERE LEFT(\`name\`, CHAR_LENGTH(?)) = ?",
          }
        `)
    })
    it('SQLite → substr/length form', () => {
        expect(q.compile(sqliteSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "al",
              "al",
            ],
            "sql": "SELECT * FROM "users" WHERE substr("name", 1, length(?)) = ?",
          }
        `)
    })
})

describe('ends_with() — per-dialect functions', () => {
    const q = t.filter(r => r.name.endsWith('ce'))
    it('DuckDB → ends_with()', () => {
        expect(q.compile(duckdbSql)).toMatchInlineSnapshot(`
      {
        "params": [
          "ce",
        ],
        "sql": "SELECT * FROM "users" WHERE ends_with("name", $1)",
      }
    `)
    })
    it('Postgres → right/length form', () => {
        expect(q.compile(postgresSql)).toMatchInlineSnapshot(`
      {
        "params": [
          "ce",
          "ce",
        ],
        "sql": "SELECT * FROM "users" WHERE right("name", length($1)) = $2",
      }
    `)
    })
    it('MySQL → RIGHT/CHAR_LENGTH form', () => {
        expect(q.compile(mysqlSql)).toMatchInlineSnapshot(`
      {
        "params": [
          "ce",
          "ce",
        ],
        "sql": "SELECT * FROM \`users\` WHERE RIGHT(\`name\`, CHAR_LENGTH(?)) = ?",
      }
    `)
    })
    it('SQLite → substr/length form', () => {
        expect(q.compile(sqliteSql)).toMatchInlineSnapshot(`
      {
        "params": [
          "ce",
          "ce",
        ],
        "sql": "SELECT * FROM "users" WHERE substr("name", length("name") - length(?) + 1) = ?",
      }
    `)
    })
})

describe('temporal_to_string() — per-dialect functions', () => {
    const q = t.derive(r => ({ d: r.created.toString('%Y-%m-%d') }))
    it('DuckDB → strftime()', () => {
        expect(q.compile(duckdbSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "%Y-%m-%d",
            ],
            "sql": "SELECT *, strftime("created", $1) AS "d" FROM "users"",
          }
        `)
    })
    it('Postgres → to_char()', () => {
        expect(q.compile(postgresSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "%Y-%m-%d",
            ],
            "sql": "SELECT *, to_char("created", $1) AS "d" FROM "users"",
          }
        `)
    })
    it('MySQL → DATE_FORMAT()', () => {
        expect(q.compile(mysqlSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "%Y-%m-%d",
            ],
            "sql": "SELECT *, DATE_FORMAT(\`created\`, ?) AS \`d\` FROM \`users\`",
          }
        `)
    })
    it('SQLite → strftime() (format-first)', () => {
        expect(q.compile(sqliteSql)).toMatchInlineSnapshot(`
          {
            "params": [
              "%Y-%m-%d",
            ],
            "sql": "SELECT *, strftime(?, "created") AS "d" FROM "users"",
          }
        `)
    })
})

describe('isIn([...values]) in every dialect', () => {
    const dialects = { duckdbSql, postgresSql, mysqlSql, sqliteSql }
    const sqlOf = (q: ty.Relation<any, any>) =>
        Object.fromEntries(Object.entries(dialects).map(([k, d]) => [k, q.compile(d).sql]))

    it('compiles to IN (...)', () => {
        const q = t.filter(r => r.name.isIn(['ann', 'bo']).and(r.id.isIn([1, 2])))
        expect(sqlOf(q)).toMatchInlineSnapshot(`
          {
            "duckdbSql": "SELECT * FROM "users" WHERE ("name" IN ($1, $2)) AND ("id" IN (1, 2))",
            "mysqlSql": "SELECT * FROM \`users\` WHERE (\`name\` IN (?, ?)) AND (\`id\` IN (1, 2))",
            "postgresSql": "SELECT * FROM "users" WHERE ("name" IN ($1, $2)) AND ("id" IN (1, 2))",
            "sqliteSql": "SELECT * FROM "users" WHERE ("name" IN (?, ?)) AND ("id" IN (1, 2))",
          }
        `)
    })

    it('leaves null literals out of the list', () => {
        expect(sqlOf(t.filter(r => r.id.isIn([1, null])))).toMatchInlineSnapshot(`
          {
            "duckdbSql": "SELECT * FROM "users" WHERE "id" IN (1)",
            "mysqlSql": "SELECT * FROM \`users\` WHERE \`id\` IN (1)",
            "postgresSql": "SELECT * FROM "users" WHERE "id" IN (1)",
            "sqliteSql": "SELECT * FROM "users" WHERE "id" IN (1)",
          }
        `)
    })

    it('compiles an empty list to null for a null operand, else FALSE', () => {
        expect(sqlOf(t.filter(r => r.id.isIn([null])))).toMatchInlineSnapshot(`
          {
            "duckdbSql": "SELECT * FROM "users" WHERE CASE WHEN "id" IS NULL THEN NULL ELSE FALSE END",
            "mysqlSql": "SELECT * FROM \`users\` WHERE CASE WHEN \`id\` IS NULL THEN NULL ELSE FALSE END",
            "postgresSql": "SELECT * FROM "users" WHERE CASE WHEN "id" IS NULL THEN NULL ELSE FALSE END",
            "sqliteSql": "SELECT * FROM "users" WHERE CASE WHEN "id" IS NULL THEN NULL ELSE FALSE END",
          }
        `)
    })

    it('compiles an empty list on a non-nullable operand to FALSE', () => {
        const strict = ty.table('strict', { id: { typecode: 'int', size: 64, nullable: false } })
        expect(sqlOf(strict.filter(r => r.id.isIn([])))).toMatchInlineSnapshot(`
          {
            "duckdbSql": "SELECT * FROM "strict" WHERE FALSE",
            "mysqlSql": "SELECT * FROM \`strict\` WHERE FALSE",
            "postgresSql": "SELECT * FROM "strict" WHERE FALSE",
            "sqliteSql": "SELECT * FROM "strict" WHERE FALSE",
          }
        `)
    })
})

describe('Table paths', () => {
    const sch = { id: 'int32' } as const
    it('quotes each part and joins with dots', () => {
        const q = ty.table(['my schema', 'my.table'], sch)
        expect(q.compile(postgresSql).sql).toMatchInlineSnapshot(
            `"SELECT * FROM "my schema"."my.table""`,
        )
        expect(q.compile(mysqlSql).sql).toMatchInlineSnapshot(
            `"SELECT * FROM \`my schema\`.\`my.table\`"`,
        )
    })
    it('quotes a user table that looks like an internal CTE name', () => {
        const q = ty.table('_cte_0', sch)
        expect(q.compile(postgresSql).sql).toMatchInlineSnapshot(`"SELECT * FROM "_cte_0""`)
    })
})

describe('static check of requirement tokens', () => {
    const Cov = ty.defineVOp({
        kind: '@stats/cov',
        args: ty.arg.object({ x: ty.arg.vop(), y: ty.arg.vop() }),
        dtype: ty.dtype('float64'),
        dshape: 'scalar',
    })
    const t = ty.table('r', { x: 'float64', y: 'float64' })
    const cov = ty.vOpToVExpr<ty.DTFloat<64>, 'scalar', '@stats/cov' | ty.ReqOf<typeof t.cols.x>>(
        Cov.make({ x: t.cols.x.toOp(), y: t.cols.y.toOp() }) as ty.IVOp<ty.DTFloat<64>, 'scalar'>,
    )
    const q = t.groupBy({ x: true }).agg({ c: cov })

    it('rejects an op the dialect has no rule for', () => {
        // @ts-expect-error cannot compile: @stats/cov
        expect(() => q.compile(duckdbSql)).toThrow('duckdb cannot compile: @stats/cov')
    })

    it('accepts it once a derived compiler has a rule for it', () => {
        const withCov = ty.extend(duckdbSql, {
            name: 'duckdb+cov',
            rules: [
                sqlKit.on(
                    Cov,
                    (op, c) => f`covar_pop(${c.compile(op.args.x)}, ${c.compile(op.args.y)})`,
                ),
            ],
        })
        expect(q.compile(withCov).sql).toContain('covar_pop("x", "y")')
        expect(ty.supports(q, withCov)).toBe(true)
        expect(ty.supports(q, duckdbSql)).toBe(false)
    })

    it('leaves a tree whose tokens are unknown to the runtime check', () => {
        const unknown = q as ty.Relation<typeof q.schema, string>
        expect(() => toSql(unknown, 'sqlite')).toThrow('sqlite cannot compile: @stats/cov')
    })
})
