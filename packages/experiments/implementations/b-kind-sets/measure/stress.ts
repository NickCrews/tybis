import type { StressSpelling } from '../../../harness/stress.js'

export const spelling: StressSpelling = {
    gates: true,
    header: `import { and, Col, gt, lit } from '../../lib/core.js'
import { duckdb, sqlite, toSql } from '../../lib/sql.js'
const at = new Col('at', 'timestamp')
const id = new Col('id', 'int')
const zero = lit(0, 'int')`,
    timestampLeaf: `gt(at, lit('2026-01-01', 'timestamp'))`,
    plainLeaf: 'gt(id, zero)',
    and: (a, b) => `and(${a}, ${b})`,
    compile: (e, d) => `toSql(${e}, ${d})`,
    render: e => `toSql(${e}, duckdb).sql`,
}
