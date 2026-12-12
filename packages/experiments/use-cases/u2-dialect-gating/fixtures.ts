import type { TableFixture } from '../../harness/index.js'

export const events = {
    name: 'events',
    schema: { id: 'int', user_id: 'int', kind: 'string', at: 'timestamp' },
    rows: [
        { id: 1, user_id: 10, kind: 'click', at: '2025-12-31T23:00:00' },
        { id: 2, user_id: 10, kind: 'view', at: '2026-01-02T10:00:00' },
        { id: 3, user_id: 11, kind: 'click', at: '2026-02-01T00:00:00' },
        { id: 4, user_id: 12, kind: 'click', at: '2026-03-01T00:00:00' },
    ],
} as const satisfies TableFixture

export const CUTOFF = '2026-01-01T00:00:00'

export const expected = (() => {
    const counts = new Map<string, number>()
    for (const e of events.rows)
        if (e.at > CUTOFF && e.id > 0) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1)
    return [...counts].map(([kind, n]) => ({ kind, n }))
})()
