import { ops } from '@tybis/core'
import { sqlDialect, sqlKit } from '../compiler.js'
import { f, param } from '../types.js'

/** Compiles to MySQL: backtick-quoted identifiers and `?` placeholders. */
export const mysqlSql = sqlDialect(
    'mysql',
    { placeholder: () => '?', quoteIdent: name => `\`${name.replace(/`/g, '``')}\`` },
    [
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
