import { ops, someVOp, type DataType, type IVOp } from '@tybis/core'
import {
    ANSI_SYNTAX,
    ansiCompileDtype,
    listElementSql,
    listRules,
    sqlDialect,
    sqlKit,
} from '../compiler.js'
import { f, param, type Sql } from '../types.js'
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

/** The parts of the subquery of {@link arraySubquery}. */
interface ArrayQuery {
    select: Sql
    where?: Sql
    orderBy: Sql
}

/**
 * An array built from the elements of `operand` by a subquery over its `unnest(...) WITH
 * ORDINALITY`, or null for a null list. `query` gets the SQL names of the element and of its
 * position, from 1. `ARRAY(...)` of a null list would be `{}`, so a null list is checked first.
 *
 * The list is read twice, by the null check and by `unnest`, so it is selected once in a derived
 * table and both read that column:
 * `(SELECT CASE WHEN l IS NULL THEN NULL ELSE ARRAY(... unnest(l) ...) END FROM (SELECT <operand> AS l) AS s)`.
 * Writing `<operand>` in both places would double the SQL at each op of a chain such as
 * `filter(...).map(...).sort()`, and might evaluate it twice.
 */
function arraySubquery(
    kind: string,
    operand: IVOp,
    c: { compile(op: IVOp): Sql },
    name: string,
    query: (element: string, position: string) => ArrayQuery,
): Sql {
    // Postgres allows no window function in a FROM clause, as `unnest(...)` would put it.
    // This rule cannot fix that on its own, since it emits one expression, so it throws, when
    // compiling for Postgres; building the op and compiling it for DuckDB work. A lowering
    // could fix it instead: move the window into a `derive` before the one that uses it, so
    // the list op reads a column of the level below, as a user can do by hand today.
    if (someVOp(operand, o => o.kind === ops.Window.kind)) {
        throw new Error(
            `postgres cannot compile: ${kind} of a window function, which Postgres cannot unnest. Derive the window in an earlier .derive()`,
        )
    }
    const element = listElementSql(name)
    const list = `${element}_l`
    const position = `${element}_i`
    const q = query(element, position)
    const from = `unnest(${list}) WITH ORDINALITY AS ${element}_t(${element}, ${position})`
    const where = q.where ? f` WHERE ${q.where}` : []
    const array = f`ARRAY(SELECT ${q.select} FROM ${[from]}${where} ORDER BY ${q.orderBy})`
    const input = f`(SELECT ${c.compile(operand)} AS ${[list]}) AS ${[`${element}_s`]}`
    return f`(SELECT CASE WHEN ${[list]} IS NULL THEN NULL ELSE ${array} END FROM ${input})`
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
            sqlKit.on(ops.ListFilter, (op, c) =>
                arraySubquery(
                    'list_filter',
                    op.args.operand,
                    c,
                    op.args.element.args.name,
                    (e, i) => ({ select: [e], where: c.compile(op.args.predicate), orderBy: [i] }),
                ),
            ),
            // Cast to the list's type: a literal in the body is an untyped parameter.
            sqlKit.on(ops.ListMap, (op, c) => {
                const array = arraySubquery(
                    'list_map',
                    op.args.operand,
                    c,
                    op.args.element.args.name,
                    (_e, i) => ({ select: c.compile(op.args.body), orderBy: [i] }),
                )
                return f`CAST(${array} AS ${[c.options.compileDtype(op.dtype)]})`
            }),
            sqlKit.on(ops.ListSort, (op, c) => {
                const direction = op.args.direction === 'desc' ? 'DESC' : 'ASC'
                const nulls = op.args.nulls === 'first' ? 'NULLS FIRST' : 'NULLS LAST'
                return arraySubquery('list_sort', op.args.operand, c, 'sort', e => ({
                    select: [e],
                    orderBy: [`${e} ${direction} ${nulls}`],
                }))
            }),
        ]),
    ],
)
