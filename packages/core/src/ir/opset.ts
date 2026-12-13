import type { AnyOpDef, NodeOf, OpMeta } from './ir.js'

/**
 * A set of op definitions with distinct kinds, known at runtime and in the type.
 *
 * It is an immutable value: {@link opSet} and {@link withoutOps} return new sets. The core ops
 * are {@link CORE_OPS}; a package that adds ops makes its own set from the core one, eg
 * `opSet(CORE_OPS, Cov)`. Every op that has been defined is also in {@link defaultOps}, which
 * `make` uses when it is not given a set.
 */
export interface OpSet<D extends AnyOpDef = AnyOpDef> {
    /** The definitions, by kind. The object has no prototype, so any string can index it. */
    readonly defs: { readonly [K in D['kind']]: Extract<D, { kind: K }> }
    /** The kinds, in the order the definitions were added. */
    readonly kinds: readonly D['kind'][]
}

/** The op definitions of an op set. */
export type OpsOf<S> = S extends OpSet<infer D> ? D : never

/** The kinds of an op set. */
export type OpKindsOf<S> = OpsOf<S>['kind']

/** The node types of an op set: a union to `switch` on by `kind`. */
export type NodesOf<S> = NodeOf<OpsOf<S>>

/** The kinds of an op set whose definitions' `meta` has the properties of `M`, eg `{ aggregate: true }`. */
export type KindsWithMeta<S, M extends OpMeta> = Extract<OpsOf<S>, { readonly meta: M }>['kind']

type DefsOfItem<I> = I extends OpSet<infer D> ? D : I

type Item = AnyOpDef | OpSet

/**
 * An op set of the given definitions and the definitions of the given sets.
 * Throws if two of them have the same kind.
 *
 * @example
 * ```ts
 * const statsOps = opSet(CORE_OPS, Cov, Corr)
 * ```
 */
export function opSet<const Is extends readonly Item[]>(
    ...items: Is
): OpSet<DefsOfItem<Is[number]>> {
    const defs: Record<string, AnyOpDef> = Object.create(null)
    const kinds: string[] = []
    const add = (def: AnyOpDef) => {
        if (Object.hasOwn(defs, def.kind)) {
            throw new Error(`An op set cannot have two ops of kind '${def.kind}'`)
        }
        defs[def.kind] = def
        kinds.push(def.kind)
    }
    for (const item of items) {
        if (isOpSet(item)) {
            for (const kind of item.kinds) add(getOp(item, kind)!)
        } else {
            add(item)
        }
    }
    return freezeSet(defs, kinds)
}

/**
 * The op set without the ops of `kinds`. Throws if one of them is not in the set.
 *
 * @example
 * ```ts
 * const noSubqueries = withoutOps(CORE_OPS, 'scalar_subquery', 'in_subquery')
 * ```
 */
export function withoutOps<D extends AnyOpDef, const K extends D['kind']>(
    set: OpSet<D>,
    ...kinds: readonly K[]
): OpSet<Exclude<D, { kind: K }>> {
    const drop = new Set<string>(kinds)
    for (const kind of drop) {
        if (!hasOp(set, kind)) throw new Error(`The op set has no op of kind '${kind}'`)
    }
    const defs: Record<string, AnyOpDef> = Object.create(null)
    const kept = set.kinds.filter(kind => !drop.has(kind))
    for (const kind of kept) defs[kind] = getOp(set, kind)!
    return freezeSet(defs, kept)
}

/** Whether `set` has an op of `kind`. */
export function hasOp<D extends AnyOpDef>(set: OpSet<D>, kind: string): kind is D['kind'] {
    return Object.hasOwn(set.defs, kind)
}

/** The definition of the op of `kind` in `set`, or undefined if it has none. */
export function getOp<D extends AnyOpDef>(set: OpSet<D>, kind: string): D | undefined {
    return hasOp(set, kind) ? (set.defs[kind] as D) : undefined
}

function isOpSet(item: Item): item is OpSet {
    return 'defs' in item && 'kinds' in item
}

function freezeSet<D extends AnyOpDef>(
    defs: Record<string, AnyOpDef>,
    kinds: readonly string[],
): OpSet<D> {
    return Object.freeze({
        defs: Object.freeze(defs),
        kinds: Object.freeze([...kinds]),
    }) as unknown as OpSet<D>
}

let defaultSet: OpSet = freezeSet(Object.create(null), [])

/**
 * The default op set: every op defined so far, by `defineVOp` or `defineROp`, in the order they
 * were first defined. A later definition of a kind replaces the earlier one, so a package loaded
 * twice, or a module reloaded, does not throw. `make` looks up the definitions of a node's
 * children here when it is not given a set.
 *
 * Each call returns an immutable snapshot; defining another op does not change it. Its type
 * cannot know which ops have been defined, so its kinds are `string`.
 */
export function defaultOps(): OpSet {
    return defaultSet
}

/** Add `def` to the default op set, replacing any op of the same kind. */
export function registerDefaultOp(def: AnyOpDef): void {
    const defs: Record<string, AnyOpDef> = Object.create(null)
    for (const kind of defaultSet.kinds) defs[kind] = getOp(defaultSet, kind)!
    const kinds = Object.hasOwn(defs, def.kind) ? defaultSet.kinds : [...defaultSet.kinds, def.kind]
    defs[def.kind] = def
    defaultSet = freezeSet(defs, kinds)
}
