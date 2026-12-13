import { isNode, isROp, type IROp, type Node } from './ir.js'
import { UnboundRelation } from './ops/relation.js'
import { describeSchema, schemaEquals } from './schema.js'

/**
 * What {@link replaceROps} matches a relation by: a placeholder by its id, a table by its path, and
 * any other relation by the node itself.
 */
function matchKey(op: IROp): unknown {
    if (op.kind === 'unbound_relation') return `unbound_relation:${op.args['id'] as string}`
    if (op.kind === 'from') return `from:${JSON.stringify(op.args['path'])}`
    return op
}

/** A relation as error messages name it. */
function describeRelation(op: IROp): string {
    const columns = `{${Object.keys(op.schema).join(', ')}}`
    if (op.kind === 'unbound_relation')
        return `relation() placeholder ${columns} with id ${op.args['id'] as string}`
    if (op.kind === 'from') return `table ${(op.args['path'] as string[]).join('.')}`
    return `relation with columns ${columns}`
}

/**
 * Return a copy of `root` with each `old` relation op in it replaced by its `new` one.
 *
 * `old` is matched by {@link matchKey}: a placeholder (`unbound_relation`) by its id, a table
 * (`from`) by its path, and any other op by identity. Each `old` is found wherever it appears,
 * and a node shared by several parents stays shared.
 *
 * Throws if a `new` has a different schema from its `old`, if a matched op in `root` has a
 * different schema from `old`, if an `old` is given twice, or if an `old` is not in `root`.
 */
export function replaceROps(root: IROp, pairs: readonly (readonly [IROp, IROp])[]): IROp {
    const byKey = new Map<unknown, { old: IROp; new: IROp }>()
    for (const [oldOp, newOp] of pairs) {
        const key = matchKey(oldOp)
        if (byKey.has(key)) {
            throw new Error(`replace() got ${describeRelation(oldOp)} to replace twice`)
        }
        if (!schemaEquals(oldOp.schema, newOp.schema)) {
            throw new Error(
                `replace() new schema {${describeSchema(newOp.schema)}} does not match old schema {${describeSchema(oldOp.schema)}}`,
            )
        }
        byKey.set(key, { old: oldOp, new: newOp })
    }
    const used = new Set<unknown>()
    const out = rewrite(root, node => {
        if (!isROp(node)) return undefined
        const key = matchKey(node)
        const pair = byKey.get(key)
        if (pair === undefined) return undefined
        if (!schemaEquals(pair.old.schema, node.schema)) {
            throw new Error(
                `replace() old ${describeRelation(node)} has schema {${describeSchema(pair.old.schema)}}, but in this relation it has {${describeSchema(node.schema)}}`,
            )
        }
        used.add(key)
        return pair.new
    })
    const unused = [...byKey].filter(([key]) => !used.has(key)).map(([, pair]) => pair.old)
    if (unused.length > 0) {
        throw new Error(
            `replace() got ${unused.length} relation(s) that are not in this relation: ${unused.map(describeRelation).join(', ')}`,
        )
    }
    return out as IROp
}

/**
 * Return a copy of `root` with its placeholder ids renumbered `$0`, `$1`, ... in the order a
 * depth-first walk of its args first reaches them.
 */
export function canonicalizeIds(root: IROp): IROp {
    const renamed = new Map<string, string>()
    const out = rewrite(root, node => {
        if (!isROp(node) || node.kind !== 'unbound_relation') return undefined
        const id = node.args['id'] as string
        let newId = renamed.get(id)
        if (newId === undefined) {
            newId = `$${renamed.size}`
            renamed.set(id, newId)
        }
        return UnboundRelation.make({ id: newId, schema: node.schema })
    })
    return out as IROp
}

/**
 * Rebuild `node`, replacing each node reachable from it that `swap` returns a replacement for.
 * Nodes are visited depth first, in the order of their args. Each node is visited once, so a node
 * reached along several paths stays one shared node, and a node with nothing replaced below it is
 * returned as is.
 */
export function rewrite(node: Node, swap: (node: Node) => Node | undefined): Node {
    const memo = new Map<Node, Node>()
    const visitNode = (n: Node): Node => {
        const done = memo.get(n)
        if (done !== undefined) return done
        const replacement = swap(n)
        let out: Node
        if (replacement !== undefined) {
            out = replacement
        } else {
            const args = visitValue(n.args) as Node['args']
            // The schema or dtype stays: each replacement has the same schema as what it replaces.
            out = args === n.args ? n : (Object.freeze({ ...n, args }) as Node)
        }
        memo.set(n, out)
        return out
    }
    const visitValue = (value: unknown): unknown => {
        if (isNode(value)) return visitNode(value)
        if (Array.isArray(value)) {
            const items = value.map(visitValue)
            return items.every((v, i) => v === value[i]) ? value : Object.freeze(items)
        }
        if (typeof value === 'object' && value !== null) {
            const entries = Object.entries(value)
            const mapped = entries.map(([k, v]) => [k, visitValue(v)] as const)
            return mapped.every(([, v], i) => v === entries[i]![1])
                ? value
                : Object.freeze(Object.fromEntries(mapped))
        }
        return value
    }
    return visitNode(node)
}
