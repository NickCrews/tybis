import { isValidDataType, type DataType } from './datatype.js'
import { isNode, type AnyOpDef, type Node, type NodeOf } from './ir.js'
import { getOp, type OpSet } from './opset.js'
import type { AnyDtReq, HasReq } from './req.js'
import type { Schema } from './schema.js'
import { suggestColumnName } from '../utils/typo.js'

/** Thrown by {@link parse}. `path` locates the problem in the input, eg `$.args.source.args.n`. */
export class ParseError extends Error {
    readonly path: string
    constructor(path: string, message: string) {
        super(`${path}: ${message}`)
        this.name = 'ParseError'
        this.path = path
    }
}

/**
 * A tree returned by {@link parse} from op set `D`. Its requirement tokens are every kind in the
 * set and every dtype, so `compile` accepts it only for a compiler that supports all of them;
 * otherwise narrow it with `supports` first.
 */
export type Parsed<D extends AnyOpDef> = NodeOf<D> & HasReq<D['kind'] | AnyDtReq>

/**
 * How deeply arrays and objects may nest inside one node's args, not counting child nodes.
 * The core ops nest at most three levels (a mem_table's rows of cells, a csv_file's backend
 * options), so this only stops hostile input from overflowing the stack.
 */
const MAX_ARGS_DEPTH = 32

type Raw = Record<string, unknown>
type Frame = { raw: Raw; path: string; def: AnyOpDef; expanded: boolean }

/**
 * Rebuild a tree from untrusted data, such as `JSON.parse` of a stored query, and check it.
 *
 * Every node must have a kind in `ops`. Each node is rebuilt with its definition's `make`, so
 * its args are checked against the definition's args schema and its `type` or `schema` function
 * runs, children first. The `dtype` and `dshape` or `schema` stored in each node must equal what
 * `make` computes, so a tree cannot claim a column has a type it does not have. A node has no
 * other keys.
 *
 * The work is linear in the size of the input: each node is checked once, and a node's checks
 * look at its children's types, not their subtrees. Nesting depth is not limited by the stack.
 * An object that appears more than once in `value` is rebuilt once, and stays shared.
 *
 * Throws a {@link ParseError} that locates the first problem found.
 *
 * @example
 * ```ts
 * const tree = parse(JSON.parse(body), CORE_OPS)
 * if (!supports(tree, sqliteSql)) throw new Error('unsupported query')
 * compile(tree, sqliteSql)
 * ```
 */
export function parse<D extends AnyOpDef>(value: unknown, ops: OpSet<D>): Parsed<D> {
    const built = new Map<object, Node>()
    // Frames that have been expanded but not built: the ancestors of the frame on top.
    const open = new Set<object>()
    const stack: Frame[] = [frameFor(value, '$', ops)]
    while (stack.length > 0) {
        const f = stack[stack.length - 1]!
        if (built.has(f.raw)) {
            stack.pop()
            continue
        }
        if (!f.expanded) {
            f.expanded = true
            open.add(f.raw)
            const children: { raw: unknown; path: string }[] = []
            collectChildren(f.raw.args, `${f.path}.args`, 0, children)
            for (let i = children.length - 1; i >= 0; i--) {
                const c = children[i]!
                if (open.has(c.raw as object)) throw new ParseError(c.path, 'the tree has a cycle')
                if (!built.has(c.raw as object)) stack.push(frameFor(c.raw, c.path, ops))
            }
            continue
        }
        stack.pop()
        open.delete(f.raw)
        const args = rebuildArgs(f.raw.args, built, `${f.path}.args`) as never
        let node: Node
        try {
            node = f.def.make(args, ops)
        } catch (e) {
            throw new ParseError(f.path, e instanceof Error ? e.message : String(e))
        }
        checkStored(f, node)
        built.set(f.raw, node)
    }
    return built.get(value as object) as Parsed<D>
}

function isPlainObject(value: unknown): value is Raw {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

/**
 * Whether `value`, found in args, is a node to rebuild. This is the test `childNodes` uses, so
 * every object that a slot schema such as `vop()` accepts as a node has been rebuilt.
 */
function looksLikeNode(value: unknown): value is Raw {
    return isPlainObject(value) && isNode(value)
}

function frameFor(value: unknown, path: string, ops: OpSet): Frame {
    if (!isPlainObject(value)) throw new ParseError(path, 'expected a node object')
    const kind = value.kind
    if (typeof kind !== 'string') throw new ParseError(path, 'expected a string kind')
    if (!isPlainObject(value.args)) throw new ParseError(`${path}.args`, 'expected an object')
    const def = getOp(ops, kind)
    if (!def) {
        const hint = suggestColumnName(kind, [...ops.kinds])
        throw new ParseError(
            `${path}.kind`,
            `unknown op kind '${kind}'${hint ? `; did you mean '${hint}'?` : ''}`,
        )
    }
    return { raw: value, path, def, expanded: false }
}

/** Push every node in `value`, not descending into nodes, with its path. */
function collectChildren(
    value: unknown,
    path: string,
    depth: number,
    out: { raw: unknown; path: string }[],
): void {
    if (depth > MAX_ARGS_DEPTH) throw new ParseError(path, 'args nest too deeply')
    if (looksLikeNode(value)) {
        out.push({ raw: value, path })
    } else if (Array.isArray(value)) {
        value.forEach((v, i) => collectChildren(v, `${path}[${i}]`, depth + 1, out))
    } else if (isPlainObject(value)) {
        for (const key of Object.keys(value)) {
            collectChildren(value[key], `${path}.${key}`, depth + 1, out)
        }
    }
}

/**
 * A copy of `value` with each node replaced by the one built from it. Throws for anything that
 * JSON cannot hold. `undefined` object values are dropped, as `JSON.stringify` drops them.
 */
function rebuildArgs(value: unknown, built: Map<object, Node>, path: string): unknown {
    if (looksLikeNode(value)) return built.get(value)
    if (Array.isArray(value)) return value.map((v, i) => rebuildArgs(v, built, `${path}[${i}]`))
    if (isPlainObject(value)) {
        const out: Raw = {}
        for (const key of Object.keys(value)) {
            // Assigning `__proto__` would set the copy's prototype instead of a key.
            if (key === '__proto__') throw new ParseError(path, "an args key cannot be '__proto__'")
            const v = value[key]
            if (v !== undefined) out[key] = rebuildArgs(v, built, `${path}.${key}`)
        }
        return out
    }
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
    if (typeof value === 'number') return value
    throw new ParseError(path, `expected a JSON value, got a ${typeof value}`)
}

const VOP_KEYS = ['kind', 'args', 'dtype', 'dshape']
const ROP_KEYS = ['kind', 'args', 'schema']

/** Check that the stored dtype and dshape, or schema, are what `make` computed. */
function checkStored(f: Frame, node: Node): void {
    const isValueOp = 'type' in f.def
    const keys = isValueOp ? VOP_KEYS : ROP_KEYS
    for (const key of Object.keys(f.raw)) {
        if (!keys.includes(key)) throw new ParseError(`${f.path}.${key}`, 'unknown node key')
    }
    for (const key of keys) {
        if (!Object.hasOwn(f.raw, key)) throw new ParseError(`${f.path}.${key}`, 'missing')
    }
    if ('dtype' in node) {
        if (!dtypeEquals(f.raw.dtype, node.dtype)) {
            throw new ParseError(
                `${f.path}.dtype`,
                `stored ${JSON.stringify(f.raw.dtype)}, but the op computes ${JSON.stringify(node.dtype)}`,
            )
        }
        if (f.raw.dshape !== node.dshape) {
            throw new ParseError(
                `${f.path}.dshape`,
                `stored ${JSON.stringify(f.raw.dshape)}, but the op computes '${node.dshape}'`,
            )
        }
    } else if (!schemaEquals(f.raw.schema, node.schema)) {
        throw new ParseError(
            `${f.path}.schema`,
            `stored ${JSON.stringify(f.raw.schema)}, but the op computes ${JSON.stringify(node.schema)}`,
        )
    }
}

/** Whether `stored` is a schema with the columns of `schema`, in its order, with equal dtypes. */
function schemaEquals(stored: unknown, schema: Schema): boolean {
    if (!isPlainObject(stored)) return false
    const names = Object.keys(schema)
    const storedNames = Object.keys(stored)
    return (
        names.length === storedNames.length &&
        names.every(
            (name, i) => storedNames[i] === name && dtypeEquals(stored[name], schema[name]!),
        )
    )
}

/** Whether `stored` is `dtype`, including nullability and, for custom dtypes, `meta`. */
function dtypeEquals(stored: unknown, dtype: DataType): boolean {
    return isValidDataType(stored) && jsonEquals(stored, dtype)
}

function jsonEquals(a: unknown, b: unknown): boolean {
    if (a === b) return true
    if (Array.isArray(a) || Array.isArray(b)) {
        return (
            Array.isArray(a) &&
            Array.isArray(b) &&
            a.length === b.length &&
            a.every((v, i) => jsonEquals(v, b[i]))
        )
    }
    if (isPlainObject(a) && isPlainObject(b)) {
        const keys = Object.keys(a).filter(k => a[k] !== undefined)
        return (
            keys.length === Object.keys(b).filter(k => b[k] !== undefined).length &&
            keys.every(k => Object.hasOwn(b, k) && jsonEquals(a[k], b[k]))
        )
    }
    return false
}
