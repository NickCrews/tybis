// The registry of use cases and measurements. The comparison site and the
// results script read this; each implementation has one test file per use
// case named `<id>.test.ts`.

export interface CaseInfo {
    readonly id: string
    readonly title: string
    /** Requirement ids from docs/op-compilation/prd.md that this case exercises. */
    readonly tags: readonly string[]
    readonly kind: 'use-case' | 'measurement'
}

export const CASES: readonly CaseInfo[] = [
    {
        id: 'u1-basic-query',
        title: 'Basic query on two dialects',
        tags: ['R10', 'R16', 'R18', 'R19'],
        kind: 'use-case',
    },
    {
        id: 'u2-dialect-gating',
        title: 'Dialect gating of an unsupported dtype',
        tags: ['R3', 'R13', 'R20', 'R23'],
        kind: 'use-case',
    },
    {
        id: 'u3-ecosystem',
        title: '3rd-party op × 3rd-party compiler',
        tags: ['R1', 'R2', 'R7', 'R8', 'R9'],
        kind: 'use-case',
    },
    {
        id: 'u4-saved-search',
        title: 'Saved search: store, migrate, reload',
        tags: ['R4', 'R5', 'R6'],
        kind: 'use-case',
    },
    {
        id: 'u5-optimizer',
        title: 'Optimizer passes outside the compiler',
        tags: ['R8', 'R11'],
        kind: 'use-case',
    },
    {
        id: 'u6-fallback',
        title: 'Native implementation with a portable fallback',
        tags: ['R9', 'R13', 'R14'],
        kind: 'use-case',
    },
    {
        id: 'u7-policy',
        title: 'A determinism policy for materialized views',
        tags: ['R11', 'R12', 'R13'],
        kind: 'use-case',
    },
    {
        id: 'u8-tooling',
        title: 'Tooling: introspection and generated docs',
        tags: ['R11', 'R21', 'R22'],
        kind: 'use-case',
    },
    {
        id: 'u9-helpers',
        title: 'Helper functions written by users',
        tags: ['R20', 'R26'],
        kind: 'use-case',
    },
    {
        id: 'u10-nullability',
        title: 'Nullable columns and null propagation',
        tags: ['R15', 'R27'],
        kind: 'use-case',
    },
    {
        id: 'u11-relational',
        title: 'Joins, subqueries and window functions',
        tags: ['R2', 'R3', 'R15', 'R16'],
        kind: 'use-case',
    },
    {
        id: 'm1-typecheck-cost',
        title: 'Type-check cost and soundness at scale',
        tags: ['R3', 'R23'],
        kind: 'measurement',
    },
    {
        id: 'm2-bundle-size',
        title: 'Bundle size of a basic query',
        tags: ['R24'],
        kind: 'measurement',
    },
    {
        id: 'm3-new-op',
        title: 'Authoring a new op',
        tags: ['R1', 'R17', 'R21'],
        kind: 'measurement',
    },
    { id: 'm4-compile-time', title: 'Compile time', tags: ['R25'], kind: 'measurement' },
]
