import type { DataType } from '../datatype.js'
import {
    childNodes,
    isROp,
    isVOp,
    type Node,
    type NodeOf,
    type ROpDef,
    type VOpDef,
} from '../ir.js'
import {
    REQ,
    SUPPORTS,
    type CompileCheck,
    type HasReq,
    type HasSupports,
    type ReqOf,
    type SupportedOf,
} from '../req.js'

/** The `typecode` of a {@link DataType}. */
export type Typecode = DataType['typecode']

/** Every typecode. */
export const ALL_TYPECODES = [
    'null',
    'string',
    'int',
    'float',
    'boolean',
    'date',
    'time',
    'timestamp',
    'interval',
    'uuid',
    'custom',
] as const satisfies readonly Typecode[]

/** Any op definition. */
export type AnyOpDef = VOpDef<string, any, any> | ROpDef<string, any, any>

/**
 * What a rule sees besides its op.
 *
 * @typeParam Out - what the compiler produces for each node
 * @typeParam T - the compiler's target, eg identifier quoting and parameter placeholders
 */
export interface Ctx<Out, T> {
    readonly target: T
    /** Compile a child node with the same compiler. */
    compile(node: Node): Out
}

/**
 * How a compiler handles one op. Create with `on` from a {@link ruleKit}.
 *
 * @typeParam D - the op definition handled
 * @typeParam Out - what the rule produces
 * @typeParam T - the compiler's target
 */
export interface Rule<D extends AnyOpDef = AnyOpDef, Out = unknown, T = unknown> {
    readonly def: D
    // Method syntax, so a Rule of a specific op is assignable to Rule<AnyOpDef>.
    /** Produce the output for `op`, using `ctx.compile` for its children. */
    emit(op: NodeOf<D>, ctx: Ctx<Out, T>): Out
    /** Whether the rule applies to this node and target. If it returns false, earlier rules for the op are tried. */
    when?(op: NodeOf<D>, target: T): boolean
}

/**
 * A rewrite of a whole tree that runs before the rules, eg the SQL planner, which turns
 * relational ops into SELECT statements. `kinds` lists the op kinds it removes, which the
 * compiler then supports without rules for them.
 */
export interface Lowering<K extends string = string> {
    readonly kinds: readonly K[]
    lower(node: Node): Node
}

/**
 * A compiler: an immutable value listing its rules. Create one with `compiler` from a
 * {@link ruleKit}, and derive others with {@link extend}.
 *
 * @typeParam Name - the compiler's name, shown in runtime errors
 * @typeParam S - the requirement tokens it supports: op kinds and `dtype:` tokens
 * @typeParam Out - what it produces for each node
 * @typeParam T - its target
 * @typeParam Result - what {@link compile} returns: `finish` applied to the root's output
 */
export interface Compiler<
    Name extends string = string,
    S extends string = string,
    Out = unknown,
    T = unknown,
    Result = Out,
> extends HasSupports<S> {
    readonly name: Name
    readonly target: T
    readonly dtypes: readonly Typecode[]
    readonly rules: readonly Rule<AnyOpDef, Out, T>[]
    readonly lowerings: readonly Lowering[]
    finish(out: Out, target: T): Result
}

/** What {@link compile} returns for compiler `C`. */
export type ResultOf<C> = C extends Compiler<any, any, any, any, infer Result> ? Result : never

/** The op kinds a list of rules handles. */
export type KindsOf<Rs extends readonly Rule<AnyOpDef, unknown, never>[]> =
    Rs[number]['def']['kind']

/** The op kinds a list of lowerings removes. */
export type LoweredKindsOf<Ls extends readonly Lowering[]> = Ls[number]['kinds'][number]

/** The `dtype:` tokens of a list of typecodes. */
export type TypecodeReq<TC extends Typecode> = TC extends Typecode ? `dtype:${TC}` : never

/**
 * Fix the output, target and result types once per compiler family, so `on` infers the op
 * type in each rule.
 *
 * @param finish - turns the root's output into the result, eg resolving SQL parameters
 *
 * @example
 * ```ts
 * const repr = ruleKit<string, {}>()
 * const reprCompiler = repr.compiler({
 *     name: 'repr',
 *     target: {},
 *     dtypes: ALL_TYPECODES,
 *     rules: [repr.on(ops.Add, (op, c) => `(${c.compile(op.args.left)} + ${c.compile(op.args.right)})`)],
 * })
 * ```
 */
export function ruleKit<Out, T, Result = Out>(
    finish: (out: Out, target: T) => Result = out => out as unknown as Result,
) {
    return {
        /**
         * A rule for op `def`. `emit` receives the node with typed `args` and `params`, and a
         * context whose `compile` compiles children. With `when`, the rule applies only to the
         * nodes and targets it accepts.
         */
        on<D extends AnyOpDef>(
            def: D,
            emit: (op: NodeOf<D>, ctx: Ctx<Out, T>) => Out,
            when?: (op: NodeOf<D>, target: T) => boolean,
        ): Rule<D, Out, T> {
            return when ? { def, emit, when } : { def, emit }
        },
        /** A compiler with these rules and lowerings. It supports their op kinds and the listed dtypes. */
        compiler<
            const Name extends string,
            const TC extends Typecode,
            const Rs extends readonly Rule<AnyOpDef, Out, T>[],
            const Ls extends readonly Lowering[] = [],
        >(c: {
            name: Name
            target: T
            dtypes: readonly TC[]
            rules: Rs
            lowerings?: Ls
        }): Compiler<Name, KindsOf<Rs> | LoweredKindsOf<Ls> | TypecodeReq<TC>, Out, T, Result> {
            return {
                name: c.name,
                target: c.target,
                dtypes: c.dtypes,
                rules: c.rules,
                lowerings: c.lowerings ?? [],
                finish,
            }
        },
    }
}

/**
 * Derive a compiler from `base`. The new rules come after the base's, and for the same op a
 * later rule wins. `dtypes` replaces the dtype set and `target` the target. The result
 * supports what `base` does plus the new rules' kinds.
 *
 * @example
 * ```ts
 * const duckdbStats = extend(duckdbSql, {
 *     name: 'duckdb+stats',
 *     rules: [sqlKit.on(Cov, (op, c) => f`covar_pop(${c.compile(op.args.x)}, ${c.compile(op.args.y)})`)],
 * })
 * ```
 */
export function extend<
    Name extends string,
    S extends string,
    Out,
    T,
    Result,
    const NewName extends string,
    const Rs extends readonly Rule<AnyOpDef, Out, T>[] = [],
    const TC extends Typecode = never,
>(
    base: Compiler<Name, S, Out, T, Result>,
    ext: { name: NewName; rules?: Rs; dtypes?: readonly TC[]; target?: T },
): Compiler<
    NewName,
    ([TC] extends [never] ? S : Exclude<S, `dtype:${string}`> | TypecodeReq<TC>) | KindsOf<Rs>,
    Out,
    T,
    Result
> {
    return {
        name: ext.name,
        target: ext.target ?? base.target,
        dtypes: ext.dtypes ?? base.dtypes,
        rules: [...base.rules, ...(ext.rules ?? [])],
        lowerings: base.lowerings,
        finish: base.finish,
    }
}

/** Something {@link compile} accepts: a node, or an object with the node behind `toOp()` or `_op`. */
export type Compilable = Node | { toOp(): Node } | { readonly _op: Node }

function rootNode(tree: Compilable): Node {
    if ('_op' in tree) return tree._op
    if ('toOp' in tree && typeof tree.toOp === 'function') return tree.toOp()
    return tree as Node
}

function typecodesOf(node: Node): Typecode[] {
    if (isVOp(node)) return [node.dtype.typecode]
    if (isROp(node)) return Object.values(node.schema).map(d => d.typecode)
    return []
}

/**
 * Compile a tree: an expression, a relation, or a node. A type error, naming what is
 * missing, unless the compiler supports every requirement token of the tree; a tree whose
 * tokens are unknown (`string`) is checked only at runtime.
 *
 * At runtime the compiler's lowerings rewrite the tree, then each node uses the last rule
 * for its op whose `when` accepts it.
 *
 * @throws if a node has no applicable rule, or a dtype the compiler does not list
 */
export function compile<Tree extends Compilable, C extends Compiler<string, string, any, any, any>>(
    tree: Tree & CompileCheck<ReqOf<Tree>, C>,
    c: C,
): ResultOf<C> {
    let node = rootNode(tree)
    for (const l of c.lowerings) node = l.lower(node)
    const byKind = new Map<string, Rule<AnyOpDef, unknown, unknown>[]>()
    for (const r of c.rules as readonly Rule<AnyOpDef, unknown, unknown>[]) {
        const list = byKind.get(r.def.kind)
        if (list) list.push(r)
        else byKind.set(r.def.kind, [r])
    }
    const dtypes = new Set<Typecode>(c.dtypes)
    const ctx: Ctx<unknown, unknown> = {
        target: c.target,
        compile(n) {
            const bad = typecodesOf(n).find(d => !dtypes.has(d))
            if (bad) throw new Error(`${c.name} cannot compile: dtype:${bad}`)
            const candidates = byKind.get(n.kind) ?? []
            for (let i = candidates.length - 1; i >= 0; i--) {
                const r = candidates[i]!
                if (!r.when || r.when(n as never, c.target)) return r.emit(n as never, ctx)
            }
            throw new Error(`${c.name} cannot compile: ${n.kind}`)
        },
    }
    return c.finish(ctx.compile(node), c.target) as ResultOf<C>
}

/**
 * Whether `c` can compile `tree`: every op kind has a rule or a lowering, and every dtype is
 * listed. A type guard, so it narrows a tree with unknown tokens to one {@link compile}
 * accepts. It does not evaluate `when` guards.
 */
export function canCompile<
    Tree extends Compilable,
    C extends Compiler<string, string, any, any, any>,
>(tree: Tree, c: C): tree is Tree & HasReq<SupportedOf<C>> {
    const kinds = new Set<string>(c.rules.map(r => r.def.kind))
    for (const l of c.lowerings) for (const k of l.kinds) kinds.add(k)
    const dtypes = new Set<Typecode>(c.dtypes)
    const stack = [rootNode(tree)]
    while (stack.length > 0) {
        const n = stack.pop()!
        if (!kinds.has(n.kind)) return false
        if (typecodesOf(n).some(d => !dtypes.has(d))) return false
        stack.push(...childNodes(n))
    }
    return true
}

export { REQ, SUPPORTS }
