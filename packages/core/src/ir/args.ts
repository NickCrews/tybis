/**
 * Schemas for the args of op definitions.
 *
 * Every op declares the shape of its args as a schema that implements
 * [Standard Schema](https://standardschema.dev) v1, the interface that zod, valibot, arktype and
 * others share. `make` checks args against it before the op's `type` or `schema` function runs,
 * and {@link parse} uses it to check trees read from JSON.
 *
 * The core ops use the small kit in this module, so the core has no dependencies. An op from
 * another package may use any Standard Schema library instead, eg
 * `z.object({ operand: z.custom<IVOp>(isVOp) })`.
 *
 * Node slots are checked shallowly: {@link vop} and {@link rop} check that a value is a node,
 * not that its subtree is valid, since every node was already checked when it was made. A
 * schema that re-validated whole subtrees would make building or parsing a tree quadratic in
 * its depth.
 */
import { isValidDataType, type DataType, type Typecode } from './datatype.js'
import { isROp, isVOp, type IROp, type IVOp, type NodeBase, type NodeOf } from './ir.js'
import type { Schema } from './schema.js'

// ---------------------------------------------------------------------------
// Standard Schema v1, copied from https://standardschema.dev so the core has no dependency.
// ---------------------------------------------------------------------------

/** A schema that implements Standard Schema v1. */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
    readonly '~standard': StandardSchemaProps<Input, Output>
}

/** The `~standard` member of a {@link StandardSchemaV1}. */
export interface StandardSchemaProps<Input = unknown, Output = Input> {
    readonly version: 1
    readonly vendor: string
    readonly validate: (
        value: unknown,
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>
    readonly types?: { readonly input: Input; readonly output: Output } | undefined
}

/** The result of validating a value against a {@link StandardSchemaV1}. */
export type StandardSchemaResult<Output> =
    | { readonly value: Output; readonly issues?: undefined }
    | { readonly issues: ReadonlyArray<StandardSchemaIssue> }

/** One problem found by a {@link StandardSchemaV1}. */
export interface StandardSchemaIssue {
    readonly message: string
    readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined
}

/** The type a Standard Schema validates to. */
export type InferOutput<S extends StandardSchemaV1> = NonNullable<S['~standard']['types']>['output']

// ---------------------------------------------------------------------------
// The kit
// ---------------------------------------------------------------------------

type Path = PropertyKey[]
type Issues = StandardSchemaIssue[]

/**
 * A schema made by this module. `check` appends an issue for each problem it finds at `path`;
 * schemas built from others call their `check` directly, so validating allocates no results.
 */
export interface ArgSchema<T> extends StandardSchemaV1<T, T> {
    /** How the schema describes the values it accepts in issues, eg `a string`. */
    readonly expected: string
    /** Whether an object schema may omit the key that holds this schema. */
    readonly optional: boolean
    check(value: unknown, path: Path, issues: Issues): void
}

function make<T>(expected: string, check: ArgSchema<T>['check'], optional = false): ArgSchema<T> {
    const s: ArgSchema<T> = {
        expected,
        optional,
        check,
        '~standard': {
            version: 1,
            vendor: 'tybis',
            validate(value) {
                const issues: Issues = []
                check(value, [], issues)
                return issues.length > 0 ? { issues } : { value: value as T }
            },
        },
    }
    return Object.freeze(s)
}

function describe(value: unknown): string {
    if (value === null) return 'null'
    if (Array.isArray(value)) return 'an array'
    if (typeof value === 'object') {
        const kind = (value as { kind?: unknown }).kind
        return typeof kind === 'string' ? `a '${kind}' node` : 'an object'
    }
    if (typeof value === 'string') return `the string ${JSON.stringify(value)}`
    return `${typeof value} ${String(value)}`
}

function leaf<T>(expected: string, ok: (value: unknown) => boolean): ArgSchema<T> {
    return make<T>(expected, (value, path, issues) => {
        if (!ok(value)) {
            issues.push({ message: `expected ${expected}, got ${describe(value)}`, path })
        }
    })
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

/** A string. */
export function string(): ArgSchema<string> {
    return leaf('a string', v => typeof v === 'string')
}

/** A finite number. */
export function number(): ArgSchema<number> {
    return leaf('a finite number', v => typeof v === 'number' && Number.isFinite(v))
}

/** An integer. */
export function int(): ArgSchema<number> {
    return leaf('an integer', v => typeof v === 'number' && Number.isInteger(v))
}

/** A boolean. */
export function boolean(): ArgSchema<boolean> {
    return leaf('a boolean', v => typeof v === 'boolean')
}

/** One of `values`, compared with `===`. */
export function literal<const V extends readonly (string | number | boolean | null)[]>(
    ...values: V
): ArgSchema<V[number]> {
    return leaf(
        values.length === 1
            ? JSON.stringify(values[0])
            : `one of ${values.map(v => JSON.stringify(v)).join(', ')}`,
        v => values.includes(v as V[number]),
    )
}

/** A value that matches the first of `schemas` that accepts it. */
export function union<const S extends readonly ArgSchema<unknown>[]>(
    ...schemas: S
): ArgSchema<S[number] extends ArgSchema<infer T> ? T : never> {
    const expected = schemas.map(s => s.expected).join(' or ')
    return make(expected, (value, path, issues) => {
        for (const s of schemas) {
            const trial: Issues = []
            s.check(value, path, trial)
            if (trial.length === 0) return
        }
        issues.push({ message: `expected ${expected}, got ${describe(value)}`, path })
    })
}

/** `schema`, or a missing key when it is a field of an {@link object}. `undefined` is accepted. */
export function optional<T>(
    schema: ArgSchema<T>,
): ArgSchema<T | undefined> & { readonly optional: true } {
    return make<T | undefined>(
        schema.expected,
        (value, path, issues) => {
            if (value !== undefined) schema.check(value, path, issues)
        },
        true,
    ) as ArgSchema<T | undefined> & { readonly optional: true }
}

/** An array whose items match `item`. */
export function array<T>(item: ArgSchema<T>): ArgSchema<readonly T[]> {
    return make<readonly T[]>(`an array of ${item.expected}`, (value, path, issues) => {
        if (!Array.isArray(value)) {
            issues.push({ message: `expected an array, got ${describe(value)}`, path })
            return
        }
        for (let i = 0; i < value.length; i++) item.check(value[i], [...path, i], issues)
    })
}

/** An array of at least one item, each matching `item`. */
export function nonEmptyArray<T>(item: ArgSchema<T>): ArgSchema<readonly [T, ...T[]]> {
    const inner = array(item)
    return make<readonly [T, ...T[]]>(
        `a non-empty array of ${item.expected}`,
        (value, path, issues) => {
            if (Array.isArray(value) && value.length === 0) {
                issues.push({ message: 'expected a non-empty array, got an empty one', path })
                return
            }
            inner.check(value, path, issues)
        },
    )
}

/** A plain object whose values match `value`, with any keys. */
export function record<T>(value: ArgSchema<T>): ArgSchema<{ readonly [key: string]: T }> {
    return make<{ readonly [key: string]: T }>(
        `an object of ${value.expected}`,
        (obj, path, issues) => {
            if (!isPlainObject(obj)) {
                issues.push({ message: `expected an object, got ${describe(obj)}`, path })
                return
            }
            for (const key of Object.keys(obj)) value.check(obj[key], [...path, key], issues)
        },
    )
}

type Shape = { readonly [key: string]: ArgSchema<any> }
type OptionalKeys<S extends Shape> = {
    [K in keyof S]: S[K] extends { readonly optional: true } ? K : never
}[keyof S]
type Prettify<T> = { [K in keyof T]: T[K] } & {}
/** The type of an {@link object} of `S`: keys whose schema is {@link optional} may be missing. */
export type InferShape<S extends Shape> = Prettify<
    {
        [K in Exclude<keyof S, OptionalKeys<S>>]: S[K] extends ArgSchema<infer T> ? T : never
    } & {
        [K in OptionalKeys<S>]?: S[K] extends ArgSchema<infer T> ? Exclude<T, undefined> : never
    }
>

/**
 * A plain object with the keys of `shape`, each matching its schema. Keys whose schema is
 * {@link optional} may be missing. Other keys are rejected, so a typo in a stored tree is an
 * error rather than an arg that every compiler ignores.
 */
export function object<const S extends Shape>(shape: S): ArgSchema<InferShape<S>> {
    const keys = Object.keys(shape)
    return make<InferShape<S>>('an object', (obj, path, issues) => {
        if (!isPlainObject(obj)) {
            issues.push({ message: `expected an object, got ${describe(obj)}`, path })
            return
        }
        for (const key of keys) {
            const s = shape[key]!
            if (!Object.hasOwn(obj, key)) {
                if (!s.optional) issues.push({ message: 'missing', path: [...path, key] })
                continue
            }
            s.check(obj[key], [...path, key], issues)
        }
        for (const key of Object.keys(obj)) {
            if (!Object.hasOwn(shape, key)) {
                issues.push({ message: 'unknown arg', path: [...path, key] })
            }
        }
    })
}

/**
 * A value that `guard` accepts, for args the other schemas cannot describe. `expected` describes
 * them in issues, eg `'a backend option value'`.
 */
export function custom<T>(guard: (value: unknown) => value is T, expected: string): ArgSchema<T> {
    return leaf(expected, guard)
}

/** The data type of typecode `TC`, eg `DTString` for `'string'`. */
export type DataTypeOf<TC extends Typecode> = Extract<DataType, { typecode: TC }>

function ofDtype(typecodes: readonly Typecode[]): string {
    return `of dtype ${typecodes.map(t => `'${t}'`).join(' or ')}`
}

/** A valid {@link DataType}, with one of `typecodes` if any are given. */
export function dtype<const TC extends readonly Typecode[] = []>(
    ...typecodes: TC
): ArgSchema<TC extends readonly [] ? DataType : DataTypeOf<TC[number]>> {
    const expected =
        typecodes.length === 0
            ? 'a data type'
            : `a data type with typecode ${typecodes.map(t => `'${t}'`).join(' or ')}`
    return leaf(
        expected,
        v =>
            isValidDataType(v) &&
            typeof v.nullable === 'boolean' &&
            (typecodes.length === 0 || typecodes.includes(v.typecode)),
    )
}

/** A {@link Schema}: an object of data types, by column name. */
export function schema(): ArgSchema<Schema> {
    return record(dtype()) as ArgSchema<Schema>
}

/**
 * A value op, whose dtype has one of `typecodes` if any are given. Its own args are not checked
 * again: it was checked when it was made.
 */
export function vop<const TC extends readonly Typecode[] = []>(
    ...typecodes: TC
): ArgSchema<TC extends readonly [] ? IVOp : IVOp<DataTypeOf<TC[number]>>> {
    const expected = typecodes.length === 0 ? 'a value op' : `a value op ${ofDtype(typecodes)}`
    return make(expected, (value, path, issues) => {
        if (!isVOp(value)) {
            issues.push({ message: `expected a value op, got ${describe(value)}`, path })
        } else if (typecodes.length > 0 && !typecodes.includes(value.dtype.typecode)) {
            issues.push({
                message: `expected ${expected}, got a '${value.kind}' of dtype '${value.dtype.typecode}'`,
                path,
            })
        }
    })
}

/** A relational op. Its own args are not checked again: it was checked when it was made. */
export function rop(): ArgSchema<IROp> {
    return leaf('a relational op', isROp)
}

/** A node made by `def`, ie one whose kind is `def.kind`, with any dtype, shape or schema. */
export function nodeOf<D extends { readonly kind: string; make(...args: any[]): NodeBase }>(
    def: D,
): ArgSchema<NodeOf<D>> {
    return make(`a '${def.kind}' node`, (value, path, issues) => {
        const ok = (isVOp(value) || isROp(value)) && (value as NodeBase).kind === def.kind
        if (!ok) {
            issues.push({ message: `expected a '${def.kind}' node, got ${describe(value)}`, path })
        }
    })
}

/** A message listing `issues`, one per line, each prefixed with its path, eg `args.left: missing`. */
export function formatIssues(issues: ReadonlyArray<StandardSchemaIssue>, prefix = 'args'): string {
    return issues
        .map(issue => {
            const keys = (issue.path ?? []).map(p =>
                typeof p === 'object' && p !== null ? p.key : p,
            )
            const at = [prefix, ...keys.map(String)].join('.')
            return `${at}: ${issue.message}`
        })
        .join('\n')
}
