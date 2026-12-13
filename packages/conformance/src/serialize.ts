import { rootNode } from '@tybis/core'
import type { Case } from './case.js'

/**
 * Cases as JSON, for implementations not written in TypeScript. Each case has its id, its
 * query's IR, which includes the fixtures' rows since they are memTables, its expected rows
 * and whether they are ordered. Timestamps are ISO 8601 strings, as `Date.prototype.toJSON`
 * writes them. One case per line, so a diff shows which cases changed.
 */
export function serializeCases(cases: readonly Case[]): string {
    const lines = cases.map(c =>
        JSON.stringify({
            id: c.id,
            query: rootNode(c.query),
            expected: c.expected,
            ordered: c.ordered,
        }),
    )
    return `[\n${lines.join(',\n')}\n]\n`
}
