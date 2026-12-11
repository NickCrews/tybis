import { type IVOp, isVOp } from './core.js'

/**
 * The value ops directly held by `op`: every own property that is an {@link IVOp},
 * an array of them, or a sort key (`{ op: IVOp }`).
 *
 * Relations held by an op (for example the relation of a scalar subquery) are not
 * descended into: their column references belong to a different scope.
 */
export function childVOps(op: IVOp): IVOp[] {
    const out: IVOp[] = []
    const visit = (value: unknown) => {
        if (isVOp(value)) {
            out.push(value)
        } else if (Array.isArray(value)) {
            for (const item of value) visit(item)
        } else if (
            value &&
            typeof value === 'object' &&
            'op' in value &&
            isVOp((value as { op: unknown }).op)
        ) {
            out.push((value as { op: IVOp }).op)
        }
    }
    for (const value of Object.values(op)) visit(value)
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
