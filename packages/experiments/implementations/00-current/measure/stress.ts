import type { StressSpelling } from '../../../harness/stress.js'

export const spelling: StressSpelling = {
    gates: false,
    header: `import * as ty from '@tybis/core'
import { duckdbSql, type SqlVOp } from '@tybis/sql'
const at = ty.col('at', 'timestamp')
const id = ty.col('id', 'int64')
const duckdb = duckdbSql`,
    timestampLeaf: `at.gt(new Date('2026-01-01'))`,
    plainLeaf: 'id.gt(0)',
    and: (a, b) => `${a}.and(${b})`,
    compile: e => `duckdb.compileVOp(${e}.toOp() as SqlVOp)`,
    renderImports: `import { flattenSql } from '@tybis/sql'`,
    render: e =>
        `flattenSql(duckdb.compileVOp(${e}.toOp() as SqlVOp)).map(f => (typeof f === 'string' ? f : '?')).join('')`,
}
