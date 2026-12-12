import { describe, it, expect } from 'vitest'
import * as ty from 'tybis'
import { DuckDbSqlCompiler } from './dialects/duckdb.js'
import { PostgresSqlCompiler } from './dialects/postgres.js'
import { MySqlSqlCompiler } from './dialects/mysql.js'
import { SqliteSqlCompiler } from './dialects/sqlite.js'
import type { SqlCompiler, SqlVOp, VOpHandlers } from './compiler.js'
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
        expect(q.compile(new DuckDbSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "alice",
            ],
            "sql": "SELECT * FROM "users" WHERE "name" = $1",
          }
        `)
    })
    it('Postgres uses $N', () => {
        expect(q.compile(new PostgresSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "alice",
            ],
            "sql": "SELECT * FROM "users" WHERE "name" = $1",
          }
        `)
    })
    it('MySQL uses ?', () => {
        expect(q.compile(new MySqlSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "alice",
            ],
            "sql": "SELECT * FROM \`users\` WHERE \`name\` = ?",
          }
        `)
    })
    it('SQLite uses ?', () => {
        expect(q.compile(new SqliteSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "alice",
            ],
            "sql": "SELECT * FROM "users" WHERE "name" = ?",
          }
        `)
    })
})

describe('contains() — per-dialect functions', () => {
    const q = t.filter(r => r.bio.contains('hello'))
    it('DuckDB → contains()', () => {
        expect(q.compile(new DuckDbSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "hello",
            ],
            "sql": "SELECT * FROM "users" WHERE contains("bio", $1)",
          }
        `)
    })
    it('Postgres → strpos() > 0', () => {
        expect(q.compile(new PostgresSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "hello",
            ],
            "sql": "SELECT * FROM "users" WHERE strpos("bio", $1) > 0",
          }
        `)
    })
    it('MySQL → LOCATE() > 0', () => {
        expect(q.compile(new MySqlSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "hello",
            ],
            "sql": "SELECT * FROM \`users\` WHERE LOCATE(?, \`bio\`) > 0",
          }
        `)
    })
    it('SQLite → instr() > 0', () => {
        expect(q.compile(new SqliteSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "hello",
            ],
            "sql": "SELECT * FROM "users" WHERE instr("bio", ?) > 0",
          }
        `)
    })
})

describe('starts_with() — per-dialect functions', () => {
    const q = t.filter(r => r.name.startsWith('al'))
    it('DuckDB → starts_with()', () => {
        expect(q.compile(new DuckDbSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "al",
            ],
            "sql": "SELECT * FROM "users" WHERE starts_with("name", $1)",
          }
        `)
    })
    it('Postgres → starts_with()', () => {
        expect(q.compile(new PostgresSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "al",
            ],
            "sql": "SELECT * FROM "users" WHERE starts_with("name", $1)",
          }
        `)
    })
    it('MySQL → LEFT/CHAR_LENGTH form', () => {
        expect(q.compile(new MySqlSqlCompiler())).toMatchInlineSnapshot(`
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
        expect(q.compile(new SqliteSqlCompiler())).toMatchInlineSnapshot(`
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
        expect(q.compile(new DuckDbSqlCompiler())).toMatchInlineSnapshot(`
      {
        "params": [
          "ce",
        ],
        "sql": "SELECT * FROM "users" WHERE ends_with("name", $1)",
      }
    `)
    })
    it('Postgres → right/length form', () => {
        expect(q.compile(new PostgresSqlCompiler())).toMatchInlineSnapshot(`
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
        expect(q.compile(new MySqlSqlCompiler())).toMatchInlineSnapshot(`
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
        expect(q.compile(new SqliteSqlCompiler())).toMatchInlineSnapshot(`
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
        expect(q.compile(new DuckDbSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "%Y-%m-%d",
            ],
            "sql": "SELECT *, strftime("created", $1) AS "d" FROM "users"",
          }
        `)
    })
    it('Postgres → to_char()', () => {
        expect(q.compile(new PostgresSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "%Y-%m-%d",
            ],
            "sql": "SELECT *, to_char("created", $1) AS "d" FROM "users"",
          }
        `)
    })
    it('MySQL → DATE_FORMAT()', () => {
        expect(q.compile(new MySqlSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "%Y-%m-%d",
            ],
            "sql": "SELECT *, DATE_FORMAT(\`created\`, ?) AS \`d\` FROM \`users\`",
          }
        `)
    })
    it('SQLite → strftime() (format-first)', () => {
        expect(q.compile(new SqliteSqlCompiler())).toMatchInlineSnapshot(`
          {
            "params": [
              "%Y-%m-%d",
            ],
            "sql": "SELECT *, strftime(?, "created") AS "d" FROM "users"",
          }
        `)
    })
})

describe('Table paths', () => {
    const sch = { id: 'int32' } as const
    it('quotes each part and joins with dots', () => {
        const q = ty.table(['my schema', 'my.table'], sch)
        expect(q.compile(new PostgresSqlCompiler()).sql).toMatchInlineSnapshot(
            `"SELECT * FROM "my schema"."my.table""`,
        )
        expect(q.compile(new MySqlSqlCompiler()).sql).toMatchInlineSnapshot(
            `"SELECT * FROM \`my schema\`.\`my.table\`"`,
        )
    })
    it('quotes a user table that looks like an internal CTE name', () => {
        const q = ty.table('_cte_0', sch)
        expect(q.compile(new PostgresSqlCompiler()).sql).toMatchInlineSnapshot(
            `"SELECT * FROM "_cte_0""`,
        )
    })
})

describe('static check of requirement tokens', () => {
    const Cov = ty.defineVOp({
        kind: '@stats/cov',
        type: (_args: { x: ty.IVOp; y: ty.IVOp }) => ({
            dtype: ty.dtype('float64'),
            dshape: 'scalar',
        }),
    })
    const t = ty.table('r', { x: 'float64', y: 'float64' })
    const cov = ty.vOpToVExpr<ty.DTFloat<64>, 'scalar', '@stats/cov' | ty.ReqOf<typeof t.cols.x>>(
        Cov.make({ x: t.cols.x.toOp(), y: t.cols.y.toOp() }, {}) as ty.IVOp<
            ty.DTFloat<64>,
            'scalar'
        >,
    )
    const q = t.groupBy({ x: true }).agg({ c: cov })

    it('rejects an op the dialect has no handler for', () => {
        // @ts-expect-error cannot compile: @stats/cov
        expect(() => q.compile(new DuckDbSqlCompiler())).toThrow(
            'No handler for VOp kind: @stats/cov',
        )
    })

    it('accepts it once a subclass declares and handles it', () => {
        const base = new DuckDbSqlCompiler().vHandlers
        class WithCov extends DuckDbSqlCompiler<'@stats/cov'> {
            override readonly vHandlers = {
                ...base,
                '@stats/cov'(this: SqlCompiler, op: ty.NodeOf<typeof Cov>) {
                    return f`covar_pop(${this.compileVOp(op.args.x as SqlVOp)}, ${this.compileVOp(op.args.y as SqlVOp)})`
                },
            } as VOpHandlers<SqlCompiler>
        }
        expect(q.compile(new WithCov()).sql).toContain('covar_pop("x", "y")')
    })

    it('leaves a tree whose tokens are unknown to the runtime check', () => {
        const unknown = q as ty.Relation<typeof q.schema, string>
        expect(() => toSql(unknown, 'sqlite')).toThrow('No handler for VOp kind: @stats/cov')
    })
})
