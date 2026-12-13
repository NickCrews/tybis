import { ops, type DataType } from '@tybis/core'
import { ANSI_TARGET, sqlDialect, sqlKit } from '../compiler.js'
import { f, param } from '../types.js'

/** The PostgreSQL type to cast a memTable column to. */
function postgresCastType(dtype: DataType): string | undefined {
    switch (dtype.typecode) {
        case 'string':
            return 'TEXT'
        case 'boolean':
            return 'BOOLEAN'
        case 'int':
            // PostgreSQL has no 1-byte integer, so int8 widens to SMALLINT.
            return { 8: 'SMALLINT', 16: 'SMALLINT', 32: 'INTEGER', 64: 'BIGINT' }[dtype.size]
        case 'float':
            return dtype.size === 64 ? 'DOUBLE PRECISION' : 'REAL'
        case 'date':
            return 'DATE'
        case 'time':
            return 'TIME'
        case 'timestamp':
            return 'TIMESTAMP'
        case 'interval':
            return 'INTERVAL'
        case 'uuid':
            return 'UUID'
        case 'null':
        case 'custom':
            return undefined
    }
}

/** Compiles to PostgreSQL. */
export const postgresSql = sqlDialect('postgres', { ...ANSI_TARGET, castType: postgresCastType }, [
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
])
