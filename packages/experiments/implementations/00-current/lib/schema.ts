import type { ColType } from '../../../harness/index.js'

const DTYPE = {
    int: 'int64',
    float: 'float64',
    string: 'string',
    boolean: 'boolean',
    timestamp: 'timestamp',
} as const
type DtypeOf = typeof DTYPE

/** Map a fixture schema onto tybis dtype names. */
export function tybisSchema<const S extends Readonly<Record<string, ColType>>>(
    schema: S,
): { -readonly [K in keyof S]: DtypeOf[S[K]] } {
    return Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, DTYPE[v]])) as never
}
