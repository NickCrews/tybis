import { compile, type CompileCheck, type Relation, type Schema } from '@tybis/core'
import { prqlCompiler } from './prql-compiler.js'
export { PRQL_RULES, prqlCompiler, prqlKit, type PrqlSupported } from './prql-compiler.js'

/** Compile a {@link Relation} to a PRQL query string. */
export function toPrql<R extends string>(
    relation: Relation<Schema, R> & CompileCheck<R, typeof prqlCompiler>,
): string {
    return compile(relation as Relation<Schema, string>, prqlCompiler)
}
