import type { Compilable } from './compilers/base.js'
import type { HasSupports } from './req.js'
import type { Schema, SchemaToJS } from './schema.js'

/** One row of a relation with schema `S`, each value the JS type of its column's dtype. */
export type RowOf<S extends Schema> = SchemaToJS<S>

/**
 * Evaluates a query and returns its rows. How it does so is its own business: a SQL engine
 * compiles the query and sends it to a database, an in-memory engine may evaluate the tree
 * directly, and a remote engine may send the IR to a server.
 *
 * `S` is the requirement tokens it supports, which {@link SupportCheck} checks a query
 * against statically, as for a compiler.
 */
export interface Engine<S extends string = string> extends HasSupports<S> {
    /** Names the engine in errors and reports, eg `'postgres/pglite'`. */
    readonly name: string
    /** Whether the engine can run `query`. The runtime check behind the static one, for trees whose tokens are `string`. */
    supports(query: Compilable): boolean
    /**
     * The rows of `query`, in its schema's column order, each value decoded to the JS type
     * of its column's dtype, as {@link JSTypeFromDtype} defines it.
     */
    run(query: Compilable): Promise<Record<string, unknown>[]>
}
