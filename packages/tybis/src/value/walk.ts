import { argNodes, isVOp, type IVOp } from '../ir.js'

/**
 * The value ops directly held by `op`, in slot order.
 *
 * Relations held by an op (for example the relation of a scalar subquery) are not
 * descended into: their column references belong to a different scope.
 */
export function childVOps(op: IVOp): IVOp[] {
    const out: IVOp[] = []
    for (const arg of Object.values(op.args)) {
        for (const node of argNodes(arg)) if (isVOp(node)) out.push(node)
    }
    return out
}

/**
 * Visit `op` and every value op below it, parents before children.
 * Return `false` from `visit` to skip the children of that op.
 */
export function walkVOp(op: IVOp, visit: (op: IVOp) => boolean | void): void {
    if (visit(op) === false) return
    for (const child of childVOps(op)) walkVOp(child, visit)
}

/** Whether `op` or any value op below it satisfies `pred`. */
export function someVOp(op: IVOp, pred: (op: IVOp) => boolean): boolean {
    let found = false
    walkVOp(op, o => {
        if (found) return false
        if (pred(o)) {
            found = true
            return false
        }
        return true
    })
    return found
}
