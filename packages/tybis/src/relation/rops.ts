import { type Schema } from './schema.js'
import { IROp, IsROpSymbol } from './irop.js'
import { IVOp } from '../value/core.js'
import type { DTBoolean } from '../datatype.js'
import type { SortSpec } from '../value/ops.js'

export abstract class BaseROp<S extends Schema = Schema, K extends string = string> implements IROp<
    S,
    K
> {
    [IsROpSymbol] = true as const
    abstract readonly kind: K

    // We compute the schema once and store it.
    private _schema: S | undefined
    protected abstract computeSchema(): S

    schema(): S {
        if (!this._schema) {
            this._schema = this.computeSchema()
        }
        return this._schema
    }
}

/**
 * The location of a table: zero or more namespace parts (eg catalog, schema)
 * followed by the table name. Each part is one literal identifier and is never split on `.`.
 */
export type TablePath = readonly [string, ...string[]]

export class FromOp<S extends Schema> extends BaseROp<S, 'from'> {
    readonly kind = 'from' as const
    constructor(
        readonly path: TablePath,
        private readonly _initialSchema: S,
    ) {
        super()
        if (path.length === 0) {
            throw new Error('Table path must have at least one part')
        }
        for (const part of path) {
            if (typeof part !== 'string' || part === '') {
                throw new Error(
                    `Table path parts must be non-empty strings, got ${JSON.stringify(path)}`,
                )
            }
        }
    }
    protected computeSchema(): S {
        return this._initialSchema
    }
}

export class FilterOp<S extends Schema> extends BaseROp<S, 'filter'> {
    readonly kind = 'filter' as const
    constructor(
        readonly source: IROp<S>,
        readonly condition: IVOp<DTBoolean>,
    ) {
        super()
    }
    protected computeSchema(): S {
        return this.source.schema()
    }
}

type DeriveOpSchema<S extends Schema, D extends Record<string, IVOp>> = Omit<S, keyof D> & {
    [K in keyof D]: ReturnType<D[K]['dtype']>
}

export class DeriveOp<S extends Schema, D extends Record<string, IVOp>> extends BaseROp<
    DeriveOpSchema<S, D>,
    'derive'
> {
    readonly kind = 'derive' as const
    constructor(
        readonly source: IROp<S>,
        readonly derivations: [string, IVOp][],
    ) {
        super()
    }
    protected computeSchema(): DeriveOpSchema<S, D> {
        const s = { ...this.source.schema() } as any
        for (const [k, v] of this.derivations) {
            s[k] = v.dtype()
        }
        return s
    }
}

export class SelectOp<S extends Schema> extends BaseROp<S, 'select'> {
    readonly kind = 'select' as const
    constructor(
        readonly source: IROp<any>,
        readonly selections: [string, IVOp][],
    ) {
        super()
    }
    protected computeSchema(): S {
        const s: any = {}
        for (const [k, v] of this.selections) {
            s[k] = v.dtype()
        }
        return s
    }
}

export class GroupOp<S extends Schema> extends BaseROp<S, 'group'> {
    readonly kind = 'group' as const
    constructor(
        readonly source: IROp<any>,
        readonly keys: [string, IVOp][],
        readonly aggregations: [string, IVOp][],
    ) {
        super()
    }
    protected computeSchema(): S {
        const s: any = {}
        for (const [k, v] of this.keys) {
            s[k] = v.dtype()
        }
        for (const [k, v] of this.aggregations) {
            s[k] = v.dtype()
        }
        return s
    }
}

export class SortOp<S extends Schema> extends BaseROp<S, 'sort'> {
    readonly kind = 'sort' as const
    constructor(
        readonly source: IROp<S>,
        readonly keys: SortSpec[],
    ) {
        super()
    }
    protected computeSchema(): S {
        return this.source.schema()
    }
}

export class TakeOp<S extends Schema> extends BaseROp<S, 'take'> {
    readonly kind = 'take' as const
    constructor(
        readonly source: IROp<S>,
        readonly n: number,
    ) {
        if (n < 0) {
            throw new Error('TakeOp requires a non-negative integer for n, got ' + n)
        }
        super()
    }
    protected computeSchema(): S {
        return this.source.schema()
    }
}

/**
 * How a {@link JoinOp} combines its inputs.
 * - `inner`, `left`, `right`, `full`: the SQL joins of those names.
 * - `cross`: every pair of rows; there is no predicate.
 * - `semi`: the left rows that match at least one right row, each once.
 * - `anti`: the left rows that match no right row.
 */
export type JoinHow = 'inner' | 'left' | 'right' | 'full' | 'cross' | 'semi' | 'anti'

/**
 * Combine two relations.
 *
 * `on` and `outputs` are evaluated over both inputs, so every column reference in
 * them carries a `side`. `outputs` names the columns of the result; for `semi` and
 * `anti` they are the left columns.
 */
export class JoinOp<S extends Schema> extends BaseROp<S, 'join'> {
    readonly kind = 'join' as const
    constructor(
        readonly left: IROp,
        readonly right: IROp,
        readonly how: JoinHow,
        readonly on: IVOp<DTBoolean> | undefined,
        readonly outputs: [string, IVOp][],
    ) {
        super()
        if ((how === 'cross') !== (on === undefined)) {
            throw new Error(
                how === 'cross'
                    ? 'A cross join takes no predicate'
                    : `A ${how} join needs a predicate`,
            )
        }
    }
    protected computeSchema(): S {
        const s: any = {}
        for (const [k, v] of this.outputs) {
            s[k] = v.dtype()
        }
        return s
    }
}

export type BuiltinROp =
    | FromOp<any>
    | FilterOp<any>
    | DeriveOp<any, any>
    | SelectOp<any>
    | GroupOp<any>
    | SortOp<any>
    | TakeOp<any>
    | JoinOp<any>
