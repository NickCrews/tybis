import { ops, type DataType } from '@tybis/core'
import { sqlDialect, sqlKit } from '../compiler.js'
import { f, param, type Sql } from '../types.js'

/**
 * The MySQL type for a dtype in `CAST`, which takes fewer type names than a column declaration:
 * eg `SIGNED`, not `BIGINT`.
 */
function mysqlCompileDtype(dtype: DataType): string {
    switch (dtype.typecode) {
        case 'string':
        case 'uuid':
            return 'CHAR'
        case 'int':
        // TRUE and FALSE are the integers 1 and 0.
        case 'boolean':
            return 'SIGNED'
        case 'float':
            return dtype.size === 64 ? 'DOUBLE' : 'FLOAT'
        case 'date':
            return 'DATE'
        case 'time':
            return 'TIME(6)'
        case 'timestamp':
            return 'DATETIME(6)'
        case 'interval':
        case 'null':
        case 'custom':
            throw new Error(`MySQL has no type for the ${dtype.typecode} dtype`)
    }
}

/** Compiles to MySQL: backtick-quoted identifiers and `?` placeholders. */
export const mysqlSql = sqlDialect(
    'mysql',
    {
        placeholder: () => '?',
        quoteIdent: name => `\`${name.replace(/`/g, '``')}\``,
        compileDtype: mysqlCompileDtype,
        // Nulls compare less than every value.
        nullsOrder: direction => (direction === 'asc' ? 'first' : 'last'),
    },
    [
        // MySQL has no `NULLS FIRST/LAST`, so a key that needs one is preceded by `x IS NULL`,
        // which sorts the non-null rows (0) before the null rows (1), or `x IS NOT NULL` for the
        // reverse. A key without `nulls` sorts nulls last.
        sqlKit.on(ops.SortKey, (op, c) => {
            const inner = c.compile(op.args.operand)
            const withDir: Sql = op.args.direction === 'desc' ? f`${inner} DESC` : inner
            const nulls = op.args.nulls ?? 'last'
            if (nulls === c.options.nullsOrder(op.args.direction)) return withDir
            return nulls === 'last'
                ? f`${inner} IS NULL, ${withDir}`
                : f`${inner} IS NOT NULL, ${withDir}`
        }),
        sqlKit.on(
            ops.Contains,
            (op, c) => f`LOCATE(${c.compile(op.args.pattern)}, ${c.compile(op.args.operand)}) > 0`,
        ),
        sqlKit.on(ops.StartsWith, (op, c) => {
            const operand = c.compile(op.args.operand)
            const prefix = c.compile(op.args.prefix)
            return f`LEFT(${operand}, CHAR_LENGTH(${prefix})) = ${prefix}`
        }),
        sqlKit.on(ops.EndsWith, (op, c) => {
            const operand = c.compile(op.args.operand)
            const suffix = c.compile(op.args.suffix)
            return f`RIGHT(${operand}, CHAR_LENGTH(${suffix})) = ${suffix}`
        }),
        sqlKit.on(
            ops.TemporalToString,
            (op, c) => f`DATE_FORMAT(${c.compile(op.args.operand)}, ${[param(op.args.format)]})`,
        ),
    ],
)
