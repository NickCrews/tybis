import type { CompileCheck, Relation, Schema } from 'tybis'
import { PrqlCompiler } from './prql-compiler.js'
export {
    PrqlCompiler,
    type SupportedPrqlVops,
    type SupportedPrqlROps,
    type PrqlSupported,
} from './prql-compiler.js'

/** Compile a {@link Relation} to a PRQL query string. */
export function toPrql<R extends string>(
    relation: Relation<Schema, R> & CompileCheck<R, PrqlCompiler>,
): string {
    const compiler = new PrqlCompiler()
    return compiler.compileROp(relation._op)
}
