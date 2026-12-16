import { ops, type DataType } from '@tybis/core'
import { ANSI_SYNTAX, ansiCompileDtype, listRules, sqlDialect, sqlKit } from '../compiler.js'
import { f, param } from '../types.js'
import { noDistinctWindows } from './no-distinct-windows.js'

/**
 * The Postgres type for a dtype: the ANSI one, and `T[]` for a list. A list of strings is
 * `TEXT[]`, the usual type for one, since Postgres's array operators do not compare a
 * `TEXT[]` with a `VARCHAR[]`. Postgres arrays have no lists of lists.
 */
function postgresCompileDtype(dtype: DataType): string {
    if (dtype.typecode !== 'list') return ansiCompileDtype(dtype)
    const element = dtype.element
    if (element.typecode === 'list') {
        throw new Error('postgres cannot compile: a list of lists. Postgres has no array of arrays')
    }
    return `${element.typecode === 'string' ? 'TEXT' : ansiCompileDtype(element)}[]`
}

/** Compiles to PostgreSQL. */
export const postgresSql = sqlDialect(
    'postgres',
    { ...ANSI_SYNTAX, compileDtype: postgresCompileDtype },
    [
        sqlKit.on(
            ops.Contains,
            (op, c) => f`strpos(${c.compile(op.args.operand)}, ${c.compile(op.args.pattern)}) > 0`,
        ),
        sqlKit.on(
            ops.StartsWith,
            (op, c) => f`starts_with(${c.compile(op.args.operand)}, ${c.compile(op.args.prefix)})`,
        ),
        sqlKit.on(ops.EndsWith, (op, c) => {
            const suffix = c.compile(op.args.suffix)
            return f`right(${c.compile(op.args.operand)}, length(${suffix})) = ${suffix}`
        }),
        sqlKit.on(
            ops.TemporalToString,
            (op, c) => f`to_char(${c.compile(op.args.operand)}, ${[param(op.args.format)]})`,
        ),
        ...noDistinctWindows('postgres'),
        ...listRules([
            // `array_length(x, 1)` is null for an empty array; `cardinality` is 0.
            sqlKit.on(ops.ListLength, (op, c) => f`cardinality(${c.compile(op.args.operand)})`),
            sqlKit.on(
                ops.ListHasAny,
                (op, c) => f`(${c.compile(op.args.operand)} && ${c.compile(op.args.values)})`,
            ),
            // `@>` is false when the second array holds a null, so the nulls are removed first.
            sqlKit.on(
                ops.ListHasAll,
                (op, c) =>
                    f`(${c.compile(op.args.operand)} @> array_remove(${c.compile(op.args.values)}, NULL))`,
            ),
        ]),
    ],
)
