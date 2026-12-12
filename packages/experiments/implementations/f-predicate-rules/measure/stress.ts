import type { StressSpelling } from '../../../harness/stress.js'

export const spelling: StressSpelling = {
    gates: true,
    header: `import { and, Col, compile, gt, lit } from '../../lib/core.js'
import { SQL_RULES } from '../../lib/sql.js'
const at = new Col('at', 'timestamp')
const id = new Col('id', 'int')
const zero = lit(0, 'int')`,
    timestampLeaf: `gt(at, lit('2026-01-01', 'timestamp'))`,
    plainLeaf: 'gt(id, zero)',
    and: (a, b) => `and(${a}, ${b})`,
    compile: (e, d) => `compile(${e}, { dialect: '${d}' } as const, SQL_RULES)`,
    renderImports: `import { finalize } from '../../lib/sql.js'`,
    render: e =>
        `finalize(compile(${e}, { dialect: 'duckdb' } as const, SQL_RULES), { dialect: 'duckdb' }).sql`,
}
