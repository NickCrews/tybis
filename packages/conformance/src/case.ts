import type { Relation, RowOf, Schema } from '@tybis/core'

/** One self-contained query and the rows it must return. */
export interface Case<S extends Schema = Schema> {
    /** Stable and unique, eg `'join/left-unmatched-nulls'`. Lists of expected failures name it. */
    readonly id: string
    /** Reads fixtures, which are `memTable()`s, so the query holds its own data. */
    readonly query: Relation<S, any>
    /** Written by hand and reviewed, never captured from an engine's output. */
    readonly expected: readonly RowOf<S>[]
    /** True only when the query's sort keys fully determine the order of its rows. */
    readonly ordered: boolean
}

/** A case, with `expected` typed by the query's schema. */
export function defineCase<S extends Schema>(c: {
    id: string
    query: Relation<S, any>
    expected: RowOf<S>[]
    ordered: boolean
}): Case<S> {
    return c
}

/**
 * - `passed`
 * - `unsupported`: the compiler or engine does not support the query. Not a failure.
 * - `failed`
 * - `expected failure`: failed, and listed in the implementation's `xfail`.
 *
 * A case listed in `xfail` that passes is reported as `failed`, so the list cannot go stale.
 */
export type CaseStatus = 'passed' | 'unsupported' | 'failed' | 'expected failure'

export interface CaseResult {
    readonly id: string
    readonly status: CaseStatus
    /** Why it failed, or, for an expected failure, why it was expected to. */
    readonly message?: string
}

/** Case ids an implementation is known to fail, each with the reason. */
export type XFail = Readonly<Record<string, string>>

/** Apply `xfail` to the outcome of running case `id`. */
export function resolveStatus(
    id: string,
    outcome: { ok: true } | { ok: false; message: string },
    xfail: XFail = {},
): CaseResult {
    const reason = xfail[id]
    if (outcome.ok) {
        return reason === undefined
            ? { id, status: 'passed' }
            : {
                  id,
                  status: 'failed',
                  message: `passed, but is listed as an expected failure: ${reason}`,
              }
    }
    return reason === undefined
        ? { id, status: 'failed', message: outcome.message }
        : { id, status: 'expected failure', message: reason }
}
