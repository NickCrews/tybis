/**
 * Fragment-based SQL representation.
 *
 * A {@link Sql} value is an array whose items are {@link SqlFragment}s or nested
 * {@link Sql} arrays. A fragment is either a string of literal SQL text or a
 * {@link Param} placeholder for a runtime value. Composing SQL with {@link f} or
 * `joinSql` nests the children instead of copying them, so building a query
 * is linear in its size however deeply it nests. {@link flattenSql} produces the
 * fragments in order, and {@link SqlCompiler.finalize} resolves the placeholders
 * into the dialect's parameter marker ($1, ?, etc.).
 */
export type Param = { readonly value: unknown }
export type SqlFragment = string | Param
export type Sql = (SqlFragment | Sql)[]

/** Final compiled output: a SQL string plus an ordered array of parameter values. */
export type CompiledQuery = { sql: string; params: unknown[] }

/** Wrap an arbitrary JS value as a parameter placeholder. */
export const param = (value: unknown): Param => ({ value })

/**
 * Tagged template for composing Sql fragments naturally.
 *
 * @example
 * f`strpos(${this.compileVOp(op.operand)}, ${this.compileVOp(op.pattern)}) > 0`
 */
export function f(strings: TemplateStringsArray, ...values: Sql[]): Sql {
    const out: Sql = []
    for (let i = 0; i < strings.length; i++) {
        const s = strings[i]
        if (s !== undefined && s !== '') out.push(s)
        if (i < values.length) {
            const v = values[i]
            if (v !== undefined) out.push(v)
        }
    }
    return out
}

/** Helper: join an array of {@link Sql} fragments with a separator string. */
export function joinSql(parts: Sql[], sep: string): Sql {
    const out: Sql = []
    for (let i = 0; i < parts.length; i++) {
        if (i > 0) out.push(sep)
        const p = parts[i]
        if (p !== undefined) out.push(p)
    }
    return out
}

/** The fragments of a {@link Sql} value in order, with the nesting removed. */
export function flattenSql(sql: Sql): SqlFragment[] {
    const out: SqlFragment[] = []
    // An explicit stack, so deeply nested SQL cannot overflow the call stack.
    const stack: { items: Sql; i: number }[] = [{ items: sql, i: 0 }]
    while (stack.length > 0) {
        const top = stack[stack.length - 1]!
        if (top.i === top.items.length) {
            stack.pop()
            continue
        }
        const item = top.items[top.i++]!
        if (Array.isArray(item)) stack.push({ items: item, i: 0 })
        else out.push(item)
    }
    return out
}
