import type { Engine, RowOf } from '../ir/engine.js'
import type { SupportCheck } from '../ir/req.js'
import type { Schema } from '../ir/schema.js'
import type { Relation } from './relation/relation.js'

/**
 * Run `query` on `engine` and return its rows. A type error, naming what is missing, if the
 * engine does not support every requirement token of the query.
 *
 * @throws if `engine.supports` rejects the query, for a query whose tokens are unknown statically
 *
 * @example
 * ```ts
 * const rows = await execute(penguins.filter(r => r.year.gt(2008)), engine)
 * //    ^? { species: string | null; year: number | null }[]
 * ```
 */
export async function execute<Sch extends Schema, R extends string, E extends Engine>(
    query: Relation<Sch, R> & SupportCheck<R, E>,
    engine: E,
): Promise<RowOf<Sch>[]> {
    if (!engine.supports(query)) {
        throw new Error(`${engine.name} cannot run this query`)
    }
    return (await engine.run(query)) as RowOf<Sch>[]
}
