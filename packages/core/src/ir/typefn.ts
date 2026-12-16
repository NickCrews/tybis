/**
 * Helpers for writing the `dtype`, `dshape` and `schema` of an op definition so that TypeScript
 * knows the exact result type, not just `DataType`.
 *
 * Written with a plain function, an op's dtype is only as precise as the function's return type:
 *
 * ```ts
 * const Add = defineVOp({
 *     kind: 'add',
 *     args: arg.object({ left: arg.vop(), right: arg.vop() }),
 *     dtype: a => dt.highestDataType(a.left.dtype, a.right.dtype),
 *     dshape: a => highestDataShape(a.left.dshape, a.right.dshape),
 * })
 * Add.make({ left: int32Col, right: float64Col }).dtype // DataType
 * ```
 *
 * Written with the helpers here, the same op gives the exact type:
 *
 * ```ts
 * const Add = defineVOp({
 *     kind: 'add',
 *     args: arg.object({ left: arg.vop(), right: arg.vop() }),
 *     dtype: highestDtypeOf('left', 'right'),
 *     dshape: shapeOf('left', 'right'),
 * })
 * Add.make({ left: int32Col, right: float64Col }).dtype // DTFloat<64>
 * ```
 *
 * Each helper, eg `highestDtypeOf`, returns an ordinary function that `make` calls to compute the
 * dtype at runtime. Its type also carries a matching type-level rule (a {@link StaticRule}), which
 * `make` uses to compute the static type. The dataframe API reads the same rule with
 * {@link RuleOut}, so `col.add(other)` and `Add.make(...)` give the same type.
 *
 * A constant, such as `dtype: dt.DTBoolean()`, needs no helper: its own type is the static type. A
 * plain function also works, but its static type is only its declared return type.
 *
 * The other way to give an op exact types is a `type` function read through the helpers in
 * `argtypes.ts`, which needs no type-level rule; see `defineVOp`. The core `Add`, `Div`,
 * `Sum`, `ColRef`, `Select` and `Derive` are written that way.
 */
import * as dt from './datatype.js'
import type { DataType } from './datatype.js'
import { highestDataShape, type DataShape, type HighestDataShape } from './datashape.js'
import type { IROp, IVOp } from './ir.js'
import type { Schema } from './schema.js'
import type { OpSet } from './opset.js'

// ---------------------------------------------------------------------------
// Type-level functions
// ---------------------------------------------------------------------------

/**
 * A function from types to a type, written as an interface. TypeScript cannot pass a generic type
 * around without its type arguments, so the input goes in `args` and the result is read from `out`,
 * which refers to the input as `this['args']`. {@link Apply} calls it.
 *
 * @example
 * ```ts
 * // Make any dtype nullable.
 * interface MakeNullable extends TypeFn<DataType> {
 *     out: { [P in keyof this['args']]: P extends 'nullable' ? true : this['args'][P] }
 * }
 * type T = Apply<MakeNullable, DTString> // { typecode: 'string'; nullable: true }
 * ```
 *
 * `Out` is a type every result fits, eg `DataType`. Declaring it lets TypeScript use a result
 * where an `Out` is needed without working the result out first.
 */
export interface TypeFn<Out = unknown> {
    readonly args: unknown
    readonly out: Out
}

/**
 * Call the type-level function `F` (see {@link TypeFn}) on the input `A`.
 *
 * @example
 * ```ts
 * type T = Apply<HighestDtypeOf, DTInt<32> | DTFloat<64>> // DTFloat<64>
 * ```
 */
export type Apply<F extends TypeFn, A> = (F & { readonly args: A })['out']

/**
 * The type-level rule that gives an op's static `dtype`, `dshape` or `schema` (whichever `Out` is)
 * from the type of its args. `make` applies it to the args it is called with. The helpers in this
 * module make these rules; you rarely write one by hand.
 *
 * A rule is a type, never a value. The whole rule takes the args type, eg
 * `{ left: IVOp<DTInt<32>>; right: IVOp<DTFloat<64>> }`. Its `core` takes only the inputs that
 * matter, eg `DTInt<32> | DTFloat<64>`, and the whole rule is the core applied to the inputs it
 * picks out of the args (see {@link TypeRule}). The dataframe builders call the core, through
 * {@link RuleOut}, because they hold the input dtypes but no args object.
 *
 * @example
 * ```ts
 * // The rule that `highestDtypeOf('left', 'right')` carries:
 * type R = TypeRule<DataType, DtypesAt<'left' | 'right'>, HighestDtypeOf> // a StaticRule<DataType>
 * type T = Apply<R, { left: IVOp<DTInt<32>>; right: IVOp<DTFloat<64>> }> // DTFloat<64>
 * type U = Apply<R['core'], DTInt<32> | DTFloat<64>> // DTFloat<64>
 * ```
 */
export interface StaticRule<Out> extends TypeFn<Out> {
    readonly core: TypeFn<Out>
}

/**
 * A {@link StaticRule} made of two type-level functions: `Select` picks the op's inputs out of its
 * args, and `Core` computes the result from those inputs. The helpers in this module build these.
 *
 * @example
 * ```ts
 * // The rule of `highestDtypeOf('left', 'right')`: take the dtypes of `left` and `right`,
 * // as a union, and give the highest of them.
 * type R = TypeRule<DataType, DtypesAt<'left' | 'right'>, HighestDtypeOf>
 * type T = Apply<R, { left: IVOp<DTInt<32>>; right: IVOp<DTFloat<64>> }> // DTFloat<64>
 * ```
 */
export interface TypeRule<
    Out,
    Select extends TypeFn,
    Core extends TypeFn<Out>,
> extends StaticRule<Out> {
    readonly core: Core
    readonly out: Apply<Core, Apply<Select, this['args']>>
}

/**
 * The rule for an output type that never changes: it gives `T` whatever the args. A constant spec
 * has this rule, eg `dtype: dt.DTBoolean()` has `Const<DTBoolean>`.
 */
export interface Const<T> extends StaticRule<T> {
    readonly core: Const<T>
    readonly out: T
}

/**
 * The type of property `K` of `A`, or `unknown` if `A` has no such property. If `K` is a union of
 * keys, the result is the union of their types.
 *
 * @example
 * ```ts
 * type T = At<{ left: number; right: string }, 'left' | 'right'> // number | string
 * ```
 *
 * Selectors use it rather than matching `A` against `{ [K]: infer T }`, which costs TypeScript more.
 */
export type At<A, K extends PropertyKey> = K extends keyof A ? A[K] : unknown

/**
 * `T` if it is a `Wide`, else `Wide`. A rule uses it to give the widest type, eg `DataType`, when
 * its input is missing or of the wrong kind.
 */
type Within<T, Wide> = T extends infer U extends Wide ? ([U] extends [never] ? Wide : U) : Wide

/**
 * The core that gives its input unchanged, or `Wide` if the input is not a `Wide`. Rules whose
 * output type is the type of one input, like {@link dtypeOf}, use it.
 *
 * @example
 * ```ts
 * type T = Apply<Same<DataType>, DTString> // DTString
 * type U = Apply<Same<DataType>, unknown> // DataType
 * ```
 */
export interface Same<Wide> extends TypeFn<Wide> {
    readonly out: Within<this['args'], Wide>
}

declare const STATIC: unique symbol

/**
 * The type of a runtime function `Fn` tagged with the static rule `F`. The tag exists only in the
 * type: at runtime the value is just `Fn`. `defineVOp` and `defineROp` read the tag to find the
 * static type of a `dtype`, `dshape` or `schema` spec.
 */
export type Typed<Fn, F extends StaticRule<unknown>> = Fn & { readonly [STATIC]: F }

/** A function made by {@link typed} or a helper here, which carries its static rule. */
export type AnyTyped = { readonly [STATIC]: StaticRule<unknown> }

/**
 * Tag the runtime function `fn` with the static rule `F`, for an output type that none of the
 * helpers here describe. Nothing checks that `fn` and `F` agree, so test them together.
 *
 * It is called twice, `typed<F>()(fn)`, so that `F` is given explicitly while the type of `fn` is
 * still inferred.
 *
 * @example
 * ```ts
 * // A scalar subquery's dtype: the dtype of its one column, made nullable.
 * dtype: typed<TypeRule<DataType, SchemaAt<'relation'>, NullableColumnOf>>()(
 *     (a: { relation: IROp }) => ({ ...Object.values(a.relation.schema)[0]!, nullable: true }),
 * ),
 * ```
 */
export function typed<F extends StaticRule<unknown>>(): <Fn>(fn: Fn) => Typed<Fn, F> {
    return fn => fn as Typed<typeof fn, F>
}

/**
 * The static rule of a `dtype`, `dshape` or `schema` spec, as `defineVOp` and `defineROp` find it:
 * - a function made by a helper here, or by {@link typed}: the rule it is tagged with;
 * - any other function: its declared return type, eg `(a) => DataType` gives `Const<DataType>`;
 * - a constant: its own type, eg `dt.DTBoolean()` gives `Const<DTBoolean>`.
 *
 * `Out` is the widest type the spec may give, eg `DataType` for a `dtype` spec.
 */
export type StaticOf<Spec, Out> = Spec extends {
    readonly [STATIC]: infer F extends StaticRule<Out>
}
    ? F
    : Spec extends (...args: any[]) => infer R
      ? Const<R extends Out ? R : Out>
      : Spec extends Out
        ? Const<Spec>
        : Const<Out>

/**
 * The type op definition `D` gives for its `Spec` (`'dtype'`, `'dshape'` or `'schema'`) when its
 * inputs have the types `In`. The dataframe builders use it, so that each rule is written only in
 * the op's definition.
 *
 * `In` is what the rule's core takes: for a dtype rule, the union of the input dtypes; for a shape
 * rule, the union of the input shapes; for a schema rule, see the helper that made it.
 *
 * @example
 * ```ts
 * // The dtype of `a + b`, where `a` is an int32 and `b` a float64:
 * type T = RuleOut<typeof ops.Add, 'dtype', DTInt<32> | DTFloat<64>> // DTFloat<64>
 * // The shape of `a + b`, where `a` is a column and `b` a literal:
 * type S = RuleOut<typeof ops.Add, 'dshape', 'columnar' | 'scalar'> // 'columnar'
 * ```
 */
export type RuleOut<
    D extends { readonly '~rules'?: { readonly [K in Spec]: StaticRule<unknown> } },
    Spec extends 'dtype' | 'dshape' | 'schema',
    In,
> = Apply<NonNullable<D['~rules']>[Spec]['core'], In>

/**
 * A validation of an op's args that their arg schema cannot express, eg "a cross join has no
 * predicate". It throws to reject the args. `ops` is the op set, for looking up the definitions of
 * child nodes, eg to read their `meta`.
 */
type Check<A> = (a: A, ops: OpSet) => void

/**
 * Add a validation to a spec made by one of the helpers here. The returned spec runs `check` on the
 * args, then `rule`, and keeps the rule's static type.
 *
 * {@link dtypeOf}, {@link argOf}, {@link schemaOf} and {@link schemaArgOf} take a check as their
 * last argument; use this for the other helpers. Annotate the check's parameter with the args it
 * reads, since TypeScript cannot infer them.
 *
 * @example
 * ```ts
 * const Join = defineROp({
 *     kind: 'join',
 *     args: arg.object({ left: ..., right: ..., on: arg.optional(arg.vop('boolean')), ... }),
 *     schema: withCheck(exprSchemaOf('outputs'), (a: { how: JoinHow; on?: IVOp }) => {
 *         if ((a.how === 'cross') !== (a.on === undefined)) {
 *             throw new Error('A cross join has no predicate, and every other join has one')
 *         }
 *     }),
 * })
 * ```
 */
export function withCheck<A, R, F extends StaticRule<unknown>>(
    rule: Typed<(a: any, ops: OpSet) => R, F>,
    check: Check<A>,
): Typed<(a: A, ops: OpSet) => R, F> {
    return typed<F>()((a: A, ops: OpSet) => {
        check(a, ops)
        return rule(a, ops)
    })
}

// ---------------------------------------------------------------------------
// Selectors: type-level functions that pick a rule's inputs out of an op's args. The helpers
// below use them; you need them only to write a rule for `typed`.
// ---------------------------------------------------------------------------

/**
 * Selector: the dtypes of the value ops at the args `Slots`, as a union. An arg that is missing or
 * is not a value op gives `DataType`.
 *
 * @example
 * ```ts
 * type T = Apply<DtypesAt<'left' | 'right'>, { left: IVOp<DTInt<32>>; right: IVOp<DTString> }>
 * // DTInt<32> | DTString
 * ```
 */
export interface DtypesAt<Slots extends string> extends TypeFn {
    readonly out: At<this['args'], Slots> extends infer O
        ? O extends IVOp<infer D>
            ? D
            : DataType
        : never
}

/**
 * Selector: the shapes of the value ops at the args `Slots`, as a union. An arg that is missing or
 * is not a value op gives `DataShape`, either shape.
 *
 * @example
 * ```ts
 * type T = Apply<ShapesAt<'left' | 'right'>, { left: IVOp<any, 'columnar'>; right: IVOp<any, 'scalar'> }>
 * // 'columnar' | 'scalar'
 * ```
 */
export interface ShapesAt<Slots extends string> extends TypeFn {
    readonly out: ShapesOf<At<this['args'], Slots>>
}

/**
 * Selector: the shapes of the value ops in the array at the arg `Slot`, as a union.
 *
 * @example
 * ```ts
 * type T = Apply<ShapesInArrayAt<'operands'>, { operands: [IVOp<any, 'scalar'>, IVOp<any, 'columnar'>] }>
 * // 'scalar' | 'columnar'
 * ```
 */
export interface ShapesInArrayAt<Slot extends string> extends TypeFn {
    readonly out: At<this['args'], Slot> extends readonly (infer O)[] ? ShapesOf<O> : DataShape
}

type ShapesOf<Ops> = Ops extends IVOp<any, infer S> ? S : DataShape

/**
 * Selector: the type of the arg `Slot` itself, eg the `dtype` arg of a column reference.
 *
 * @example
 * ```ts
 * type T = Apply<ArgAt<'dtype'>, { name: 'x'; dtype: DTInt<32> }> // DTInt<32>
 * ```
 */
export interface ArgAt<Slot extends string> extends TypeFn {
    readonly out: At<this['args'], Slot>
}

/**
 * Selector: the schema of the relational op at the arg `Slot`, or `Schema` if it is not one.
 *
 * @example
 * ```ts
 * type T = Apply<SchemaAt<'source'>, { source: IROp<{ id: DTInt<64> }> }> // { id: DTInt<64> }
 * ```
 */
export interface SchemaAt<Slot extends string> extends TypeFn {
    readonly out: At<this['args'], Slot> extends IROp<infer S> ? S : Schema
}

/**
 * Selector: the records of value ops at the args `Slots`, merged into one record. A group uses it:
 * its columns are its `keys` and then its `aggs`.
 *
 * @example
 * ```ts
 * type T = Apply<RecordsAt<'keys' | 'aggs'>, { keys: { k: IVOp<DTString> }; aggs: { n: IVOp<DTInt<64>> } }>
 * // { k: IVOp<DTString> } & { n: IVOp<DTInt<64>> }
 * ```
 */
export interface RecordsAt<Slots extends string> extends TypeFn {
    readonly out: UnionToIntersection<At<this['args'], Slots>>
}

/**
 * Selector: a pair of the schema of the relational op at the arg `Source` and the record of value
 * ops at the arg `Slot`. A derive uses it: it adds the values of `exprs` to the columns of `source`.
 *
 * @example
 * ```ts
 * type T = Apply<SchemaAndRecordAt<'source', 'exprs'>, { source: IROp<{ a: DTInt<32> }>; exprs: { b: IVOp<DTString> } }>
 * // [{ a: DTInt<32> }, { b: IVOp<DTString> }]
 * ```
 */
export interface SchemaAndRecordAt<Source extends string, Slot extends string> extends TypeFn {
    readonly out: [Apply<SchemaAt<Source>, this['args']>, At<this['args'], Slot>]
}

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
    x: infer I,
) => void
    ? I
    : never

// ---------------------------------------------------------------------------
// Data shapes
// ---------------------------------------------------------------------------

/**
 * Core: the shape of a value computed from inputs whose shapes are the union `this['args']`, eg
 * `'scalar' | 'columnar'`. It is columnar if
 * any input may be columnar, since the result then has one value per row, and scalar otherwise. An
 * input whose shape is not known statically, `DataShape`, counts as columnar.
 *
 * @example
 * ```ts
 * type T = Apply<HighestShape, 'scalar' | 'columnar'> // 'columnar'
 * type U = Apply<HighestShape, 'scalar'> // 'scalar'
 * ```
 */
export interface HighestShape extends TypeFn<DataShape> {
    readonly out: this['args'] extends infer S extends DataShape ? HighestDataShape<[S]> : DataShape
}

/**
 * A `dshape` spec for an op that computes one result per row of its inputs, like `+` or `upper()`:
 * the result is columnar if any of the value ops at the arg `slots` is columnar, and scalar if all
 * of them are scalars.
 *
 * @example
 * ```ts
 * const Add = defineVOp({
 *     kind: 'add',
 *     args: arg.object({ left: arg.vop(), right: arg.vop() }),
 *     dtype: highestDtypeOf('left', 'right'),
 *     dshape: shapeOf('left', 'right'),
 * })
 * Add.make({ left: someColumn, right: someLiteral }).dshape // 'columnar'
 * Add.make({ left: someLiteral, right: otherLiteral }).dshape // 'scalar'
 * ```
 */
export function shapeOf<const Slots extends readonly [string, ...string[]]>(
    ...slots: Slots
): Typed<
    (a: { readonly [P in Slots[number]]: IVOp }) => DataShape,
    TypeRule<DataShape, ShapesAt<Slots[number]>, HighestShape>
> {
    return typed<TypeRule<DataShape, ShapesAt<Slots[number]>, HighestShape>>()(
        (a: { readonly [P in Slots[number]]: IVOp }) => {
            const [first, ...rest] = slots.map(s => (a as Record<string, IVOp>)[s]!.dshape)
            return highestDataShape(first!, ...rest)
        },
    )
}

/**
 * Like {@link shapeOf}, for an op whose inputs are an array of value ops at the arg `slot`, like
 * `coalesce(a, b, c)`. Throws if the array is empty.
 *
 * @example
 * ```ts
 * const Coalesce = defineVOp({
 *     kind: 'coalesce',
 *     args: arg.object({ operands: arg.array(arg.vop()), dtype: arg.dtype() }),
 *     dtype: argOf('dtype'),
 *     dshape: shapeOfEach('operands'),
 * })
 * ```
 */
export function shapeOfEach<const Slot extends string>(
    slot: Slot,
): Typed<
    (a: { readonly [P in Slot]: readonly IVOp[] }) => DataShape,
    TypeRule<DataShape, ShapesInArrayAt<Slot>, HighestShape>
> {
    return typed<TypeRule<DataShape, ShapesInArrayAt<Slot>, HighestShape>>()(
        (a: { readonly [P in Slot]: readonly IVOp[] }) => {
            const [first, ...rest] = a[slot].map(o => o.dshape)
            if (first === undefined) throw new Error(`${slot} needs at least one op`)
            return highestDataShape(first, ...rest)
        },
    )
}

// ---------------------------------------------------------------------------
// Data types
// ---------------------------------------------------------------------------

/**
 * A `dtype` spec for an op whose result has the dtype of the value op at the arg `slot`, like
 * `sum(x)` or `min(x)`, which have the dtype of `x`.
 *
 * `check`, if given, runs first and throws to reject the args. Annotate its parameter if it reads
 * args other than `slot`.
 *
 * @example
 * ```ts
 * const Sum = defineVOp({
 *     kind: 'sum',
 *     args: arg.object({ operand: arg.vop() }),
 *     dtype: dtypeOf('operand'),
 *     dshape: 'scalar',
 * })
 * Sum.make({ operand: int32Col }).dtype // DTInt<32>
 *
 * // With a check:
 * dtype: dtypeOf('operand', a => assertOrderable(a.operand.dtype, 'min')),
 * ```
 */
export function dtypeOf<
    const Slot extends string,
    A extends { readonly [P in Slot]: IVOp } = { readonly [P in Slot]: IVOp },
>(
    slot: Slot,
    check?: Check<A>,
): Typed<(a: A, ops: OpSet) => DataType, TypeRule<DataType, DtypesAt<Slot>, Same<DataType>>> {
    return typed<TypeRule<DataType, DtypesAt<Slot>, Same<DataType>>>()((a: A, ops: OpSet) => {
        check?.(a, ops)
        return a[slot].dtype
    })
}

/**
 * A `dtype` spec for an op that is given its dtype in its args, like a column reference
 * (`{ name: 'x', dtype: DTInt(32) }`): the result has the dtype at the arg `slot`.
 *
 * `check`, if given, runs first and throws to reject the args.
 *
 * @example
 * ```ts
 * const ColRef = defineVOp({
 *     kind: 'col_ref',
 *     args: arg.object({ name: arg.string(), dtype: arg.dtype() }),
 *     dtype: argOf('dtype'),
 *     dshape: 'columnar',
 * })
 * ColRef.make({ name: 'x', dtype: dt.DTInt(32) }).dtype // DTInt<32>
 * ```
 */
export function argOf<
    const Slot extends string,
    A extends { readonly [P in Slot]: DataType } = { readonly [P in Slot]: DataType },
>(
    slot: Slot,
    check?: Check<A>,
): Typed<(a: A, ops: OpSet) => DataType, TypeRule<DataType, ArgAt<Slot>, Same<DataType>>> {
    return typed<TypeRule<DataType, ArgAt<Slot>, Same<DataType>>>()((a: A, ops: OpSet) => {
        check?.(a, ops)
        return a[slot]
    })
}

/**
 * A `schema` spec for a relational op that is given its schema in its args, like a table read from
 * a database (`{ path: ['t'], schema: { id: DTInt(64) } }`): the result has the schema at the arg
 * `slot`.
 *
 * `check`, if given, runs first and throws to reject the args.
 *
 * @example
 * ```ts
 * const From = defineROp({
 *     kind: 'from',
 *     args: arg.object({ path: arg.nonEmptyArray(arg.string()), schema: arg.schema() }),
 *     schema: schemaArgOf('schema'),
 * })
 * From.make({ path: ['t'], schema: { id: dt.DTInt(64) } }).schema // { id: DTInt<64> }
 * ```
 */
export function schemaArgOf<
    const Slot extends string,
    A extends { readonly [P in Slot]: Schema } = { readonly [P in Slot]: Schema },
>(
    slot: Slot,
    check?: Check<A>,
): Typed<(a: A, ops: OpSet) => Schema, TypeRule<Schema, ArgAt<Slot>, Same<Schema>>> {
    return typed<TypeRule<Schema, ArgAt<Slot>, Same<Schema>>>()((a: A, ops: OpSet) => {
        check?.(a, ops)
        return a[slot]
    })
}

/**
 * The dtype of arithmetic on numbers of the dtypes `Ds`, a union: the widest of them, eg an int32
 * and a float64 give a float64. If one of them is not known statically (the wide `DataType`), the
 * result is `NumericDataType`, any number.
 *
 * @example
 * ```ts
 * type T = HighestDtype<DTInt<32> | DTFloat<64>> // DTFloat<64>
 * type U = HighestDtype<DTInt<32> | DataType> // NumericDataType
 * ```
 */
export type HighestDtype<Ds> = DataType extends Ds
    ? dt.NumericDataType
    : dt.HighestDataType<[Extract<Ds, DataType>]> extends infer H extends dt.NumericDataType
      ? [H] extends [never]
          ? dt.NumericDataType
          : H
      : dt.NumericDataType

/**
 * Core of {@link highestDtypeOf}: {@link HighestDtype} of the input dtypes.
 *
 * @example
 * ```ts
 * type T = Apply<HighestDtypeOf, DTInt<32> | DTFloat<64>> // DTFloat<64>
 * ```
 */
export interface HighestDtypeOf extends TypeFn<dt.NumericDataType> {
    readonly out: HighestDtype<this['args']>
}

/**
 * A `dtype` spec for arithmetic like `+`, `-` and `*`: the result has the widest numeric dtype of
 * the value ops at the arg `slots`, eg an int32 plus a float64 is a float64. Throws if any of them
 * is not an int or a float.
 *
 * @example
 * ```ts
 * const Add = defineVOp({
 *     kind: 'add',
 *     args: arg.object({ left: arg.vop(), right: arg.vop() }),
 *     dtype: highestDtypeOf('left', 'right'),
 *     dshape: shapeOf('left', 'right'),
 * })
 * Add.make({ left: int32Col, right: float64Col }).dtype // DTFloat<64>
 * ```
 */
export function highestDtypeOf<const Slots extends readonly [string, ...string[]]>(
    ...slots: Slots
): Typed<
    (a: { readonly [P in Slots[number]]: IVOp }) => DataType,
    TypeRule<DataType, DtypesAt<Slots[number]>, HighestDtypeOf>
> {
    return typed<TypeRule<DataType, DtypesAt<Slots[number]>, HighestDtypeOf>>()(
        (a: { readonly [P in Slots[number]]: IVOp }) => {
            const [first, ...rest] = slots.map(s => (a as Record<string, IVOp>)[s]!.dtype)
            return dt.highestDataType(first!, ...rest)
        },
    )
}

/**
 * Core of {@link quotientDtypeOf}: like {@link HighestDtypeOf}, but an int result becomes a
 * float64.
 *
 * @example
 * ```ts
 * type T = Apply<QuotientDtypeOf, DTInt<32> | DTInt<64>> // DTFloat<64>
 * type U = Apply<QuotientDtypeOf, DTInt<32> | DTFloat<32>> // DTFloat<32>
 * ```
 */
export interface QuotientDtypeOf extends TypeFn<dt.NumericDataType> {
    readonly out: HighestDtype<this['args']> extends infer H extends dt.NumericDataType
        ? H extends dt.DTInt
            ? dt.DTFloat<64>
            : H
        : never
}

/**
 * A `dtype` spec for division: the widest numeric dtype of the value ops at the args `left` and
 * `right`, except that dividing ints gives a float64, so `7 / 2` is `3.5`, not `3`.
 *
 * @example
 * ```ts
 * const Div = defineVOp({
 *     kind: 'div',
 *     args: arg.object({ left: arg.vop(), right: arg.vop() }),
 *     dtype: quotientDtypeOf('left', 'right'),
 *     dshape: shapeOf('left', 'right'),
 * })
 * Div.make({ left: int32Col, right: int64Col }).dtype // DTFloat<64>
 * ```
 */
export function quotientDtypeOf<const L extends string, const R extends string>(
    left: L,
    right: R,
): Typed<
    (a: { readonly [P in L | R]: IVOp }) => DataType,
    TypeRule<DataType, DtypesAt<L | R>, QuotientDtypeOf>
> {
    return typed<TypeRule<DataType, DtypesAt<L | R>, QuotientDtypeOf>>()(
        (a: { readonly [P in L | R]: IVOp }) => dt.quotientDataType(a[left].dtype, a[right].dtype),
    )
}

/**
 * The `fields` of the interval dtypes `D`, a union, eg `'month' | 'month_day'`, or any fields for
 * a dtype that is not an interval.
 */
type FieldsOf<D> = D extends dt.DTInterval<infer F> ? F : dt.IntervalFields

/**
 * Core of {@link widerIntervalOf}: an interval with the widest fields of the input intervals.
 *
 * @example
 * ```ts
 * type T = Apply<WiderIntervalOf, DTInterval<'month'> | DTInterval<'month_day'>>
 * // DTInterval<'month_day'>
 * ```
 */
export interface WiderIntervalOf extends TypeFn<dt.DTInterval> {
    readonly out: dt.DTInterval<
        dt.WiderIntervalFields<FieldsOf<this['args']>, FieldsOf<this['args']>>
    >
}

/**
 * A `dtype` spec for adding or subtracting two intervals: an interval with the wider fields of the
 * intervals at the args `left` and `right`. An interval's fields say which of its parts may be
 * nonzero: `'month'`, `'month_day'` or `'month_day_time'`. So 1 month plus 3 days is a
 * `'month_day'` interval. Throws if either arg is not an interval.
 *
 * @example
 * ```ts
 * const IntervalAdd = defineVOp({
 *     kind: 'interval_add',
 *     args: arg.object({ left: arg.vop('interval'), right: arg.vop('interval') }),
 *     dtype: widerIntervalOf('left', 'right'),
 *     dshape: shapeOf('left', 'right'),
 * })
 * ```
 */
export function widerIntervalOf<const L extends string, const R extends string>(
    left: L,
    right: R,
): Typed<
    (a: { readonly [P in L | R]: IVOp }) => DataType,
    TypeRule<DataType, DtypesAt<L | R>, WiderIntervalOf>
> {
    return typed<TypeRule<DataType, DtypesAt<L | R>, WiderIntervalOf>>()(
        (a: { readonly [P in L | R]: IVOp }) => {
            const fields = (slot: string) => {
                const d = (a as Record<string, IVOp>)[slot]!.dtype
                if (d.typecode !== 'interval') {
                    throw new Error(`expected an interval, got ${JSON.stringify(d)}`)
                }
                return d.fields
            }
            return dt.DTInterval(dt.widerIntervalFields(fields(left), fields(right)))
        },
    )
}

/**
 * Core of {@link intervalOf}: an interval with the fields of the input interval.
 *
 * @example
 * ```ts
 * type T = Apply<IntervalOf, DTInterval<'month_day'>> // DTInterval<'month_day'>
 * ```
 */
export interface IntervalOf extends TypeFn<dt.DTInterval> {
    readonly out: dt.DTInterval<FieldsOf<this['args']>>
}

/**
 * A `dtype` spec for an op that scales an interval, like an interval times an integer: an interval
 * with the fields of the interval at the arg `slot`. The result is nullable.
 *
 * @example
 * ```ts
 * const IntervalMul = defineVOp({
 *     kind: 'interval_mul',
 *     args: arg.object({ interval: arg.vop('interval'), factor: arg.vop('int') }),
 *     dtype: intervalOf('interval'),
 *     dshape: shapeOf('interval', 'factor'),
 * })
 * ```
 */
export function intervalOf<const Slot extends string>(
    slot: Slot,
): Typed<
    (a: { readonly [P in Slot]: IVOp<dt.DTInterval> }) => DataType,
    TypeRule<DataType, DtypesAt<Slot>, IntervalOf>
> {
    return typed<TypeRule<DataType, DtypesAt<Slot>, IntervalOf>>()(
        (a: { readonly [P in Slot]: IVOp<dt.DTInterval> }) => dt.DTInterval(a[slot].dtype.fields),
    )
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

// Forces TS to display a computed type as a flat object literal in IDE hovers.
type Prettify<T> = { [K in keyof T]: T[K] } & {}

/**
 * `T` if it is a `Schema`, else `Schema`. A schema built by a mapped type, eg
 * `{ [K in keyof E]: ... }`, is one, but TypeScript cannot see that until `E` is known, so rules
 * wrap such types in this.
 */
export type AsSchema<T> = T extends Schema ? T : Schema

/**
 * The dtype of a value `V`: a value op (`op.dtype`), a dataframe expression (`expr.dtype()`) or a
 * dtype itself. Anything else gives `DataType`.
 *
 * @example
 * ```ts
 * type A = DtypeOfValue<IVOp<DTString>> // DTString
 * type B = DtypeOfValue<StringExpr> // DTString
 * type C = DtypeOfValue<DTInt<32>> // DTInt<32>
 * ```
 */
export type DtypeOfValue<V> = V extends { readonly dtype: infer D extends DataType }
    ? D
    : V extends { dtype(): infer D extends DataType }
      ? D
      : V extends DataType
        ? V
        : DataType

/**
 * The schema of a record of named values: each name with its value's dtype (see
 * {@link DtypeOfValue}). A record whose keys are not known statically gives `Schema`.
 *
 * @example
 * ```ts
 * type S = ExprSchema<{ total: IVOp<DTInt<64>>; name: IVOp<DTString> }>
 * // { total: DTInt<64>; name: DTString }
 * ```
 */
export type ExprSchema<E> = string extends keyof E
    ? Schema
    : Prettify<{ -readonly [K in keyof E]: DtypeOfValue<E[K]> }>

/**
 * A `schema` spec for a relational op that keeps the columns of the relation at the arg `slot`,
 * like a filter, sort or limit, which keep their source's columns.
 *
 * `check`, if given, runs first and throws to reject the args.
 *
 * @example
 * ```ts
 * const Filter = defineROp({
 *     kind: 'filter',
 *     args: arg.object({ source: arg.rop(), condition: arg.vop('boolean') }),
 *     schema: schemaOf('source'),
 * })
 * Filter.make({ source: people, condition }).schema // the schema of `people`
 *
 * // With a check:
 * schema: schemaOf('source', (a: { source: IROp; n: number }) => {
 *     if (a.n < 0) throw new Error('n must be non-negative')
 * }),
 * ```
 */
export function schemaOf<
    const Slot extends string,
    A extends { readonly [P in Slot]: IROp } = { readonly [P in Slot]: IROp },
>(
    slot: Slot,
    check?: Check<A>,
): Typed<(a: A, ops: OpSet) => Schema, TypeRule<Schema, SchemaAt<Slot>, Same<Schema>>> {
    return typed<TypeRule<Schema, SchemaAt<Slot>, Same<Schema>>>()((a: A, ops: OpSet) => {
        check?.(a, ops)
        return a[slot].schema
    })
}

function exprSchema(exprs: { readonly [name: string]: IVOp }): Schema {
    const s: Schema = {}
    for (const [k, v] of Object.entries(exprs)) s[k] = v.dtype
    return s
}

type Exprs = { readonly [name: string]: IVOp }

/**
 * Core of {@link exprSchemaOf}: {@link ExprSchema} of the input record, whose values may be value
 * ops, expressions or dtypes.
 *
 * @example
 * ```ts
 * type T = Apply<ExprSchemaOf, { x: IVOp<DTInt<32>>; y: DTString }> // { x: DTInt<32>; y: DTString }
 * ```
 */
export interface ExprSchemaOf extends TypeFn<Schema> {
    readonly out: AsSchema<ExprSchema<this['args']>>
}

/**
 * A `schema` spec for a relational op whose columns are named expressions in its args, like a
 * select (`{ exprs: { total: ..., name: ... } }`): one column per expression, with its name and
 * dtype. With several `slots`, their columns come in that order, eg a group's `keys` and then its
 * `aggs`; if two slots use the same name, the later slot's column is kept.
 *
 * @example
 * ```ts
 * const Select = defineROp({
 *     kind: 'select',
 *     args: arg.object({ source: arg.rop(), exprs: arg.record(arg.vop()) }),
 *     schema: exprSchemaOf('exprs'),
 * })
 * Select.make({ source: t, exprs: { x: int32Col } }).schema // { x: DTInt<32> }
 *
 * const Group = defineROp({
 *     kind: 'group',
 *     args: arg.object({ source: arg.rop(), keys: arg.record(arg.vop()), aggs: arg.record(arg.vop()) }),
 *     schema: exprSchemaOf('keys', 'aggs'),
 * })
 * ```
 */
export function exprSchemaOf<const Slots extends readonly [string, ...string[]]>(
    ...slots: Slots
): Typed<
    (a: { readonly [P in Slots[number]]: Exprs }) => Schema,
    TypeRule<Schema, RecordsAt<Slots[number]>, ExprSchemaOf>
> {
    return typed<TypeRule<Schema, RecordsAt<Slots[number]>, ExprSchemaOf>>()(
        (a: { readonly [P in Slots[number]]: Exprs }) => {
            let s: Schema = {}
            for (const slot of slots) {
                s = { ...s, ...exprSchema((a as Record<string, Exprs>)[slot]!) }
            }
            return s
        },
    )
}

/**
 * Core of {@link extendSchemaOf}. Its input is a pair `[S, E]` of a schema and a record of values;
 * the result is `S` with a column for each value of `E` added, replacing any column of the same
 * name.
 *
 * @example
 * ```ts
 * type T = Apply<ExtendSchemaOf, [{ a: DTInt<32>; b: DTString }, { b: IVOp<DTFloat<64>> }]>
 * // { a: DTInt<32>; b: DTFloat<64> }
 * ```
 */
export interface ExtendSchemaOf extends TypeFn<Schema> {
    readonly out: this['args'] extends [infer S, infer E]
        ? string extends keyof E
            ? Schema
            : AsSchema<Prettify<Omit<S, keyof E> & ExprSchema<E>>>
        : Schema
}

/**
 * A `schema` spec for a relational op that adds columns to a relation, like a derive (in other
 * libraries, mutate or with_columns): the columns of the relation at the arg `source`, then one for
 * each named expression at the arg `slot`. An expression with the name of an existing column
 * replaces that column.
 *
 * @example
 * ```ts
 * const Derive = defineROp({
 *     kind: 'derive',
 *     args: arg.object({ source: arg.rop(), exprs: arg.record(arg.vop()) }),
 *     schema: extendSchemaOf('source', 'exprs'),
 * })
 * // `t` has the columns { a: int32, b: string }:
 * Derive.make({ source: t, exprs: { b: float64Col, c: boolCol } }).schema
 * // { a: DTInt<32>; b: DTFloat<64>; c: DTBoolean }
 * ```
 */
export function extendSchemaOf<const Source extends string, const Slot extends string>(
    source: Source,
    slot: Slot,
): Typed<
    (a: { readonly [P in Source]: IROp } & { readonly [P in Slot]: Exprs }) => Schema,
    TypeRule<Schema, SchemaAndRecordAt<Source, Slot>, ExtendSchemaOf>
> {
    return typed<TypeRule<Schema, SchemaAndRecordAt<Source, Slot>, ExtendSchemaOf>>()(
        (a: { readonly [P in Source]: IROp } & { readonly [P in Slot]: Exprs }) => ({
            ...(a[source] as IROp).schema,
            ...exprSchema(a[slot] as Exprs),
        }),
    )
}
