import type { StressSpelling } from '../../../harness/stress.js'

export const spelling: StressSpelling = {
    gates: true,
    header: `import { col, lit } from '../../lib/core.js'
import { duckdb, sqlite, toSql } from '../../lib/sql.js'
const at = col('at', 'timestamp')
const id = col('id', 'int')
const zero = lit(0, 'int')`,
    timestampLeaf: `at.gt(lit('2026-01-01', 'timestamp'))`,
    plainLeaf: 'id.gt(zero)',
    and: (a, b) => `${a}.and(${b})`,
    compile: (e, d) => `toSql(${e}, ${d})`,
    render: e => `toSql(${e}, duckdb).sql`,
}
