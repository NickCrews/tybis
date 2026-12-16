import { ops } from '@tybis/core'
import { sqlKit } from '../compiler.js'

/**
 * A rule for a dialect that rejects `COUNT(DISTINCT x) OVER (...)`, such as Postgres, SQLite
 * and MySQL: a `count_distinct` under a window is an error at compile time rather than at the
 * database. DuckDB accepts it.
 */
export function noDistinctWindows(dialect: string) {
    return [
        sqlKit.on(
            ops.Window,
            (): never => {
                throw new Error(
                    `${dialect} cannot compile: countDistinct() under a window. ${dialect} does not allow DISTINCT in window functions`,
                )
            },
            op => op.args.func.kind === ops.CountDistinct.kind,
        ),
    ] as const
}
