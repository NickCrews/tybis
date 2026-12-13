import { defineVOp, type DataType, type DataShape, type NodeOf } from '@tybis/core'

/**
 * Op for a raw SQL fragment. `dtype` and `dshape` are caller-provided type hints used
 * while building expressions; they have no effect on the SQL, so wrong values can produce
 * code that type-checks but fails or returns wrong results when run.
 */
export const RawSql = defineVOp({
    kind: 'raw_sql',
    type: (a: { rawSql: string; dtype: DataType; dshape: DataShape }) => ({
        dtype: a.dtype,
        dshape: a.dshape,
    }),
})
export type RawSqlOp = NodeOf<typeof RawSql>
