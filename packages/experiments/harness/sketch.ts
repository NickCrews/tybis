// Code sketches of the m1 and m4 trees, shown on the site next to each scenario.
// `at` is a timestamp column, `ts` a timestamp literal, `id` an int column.

const LEAF = 'gt(at, ts)'
const PLAIN = 'gt(id, 0)'

const chainOf = (n: number): string => {
    let e = LEAF
    for (let i = 0; i < n; i++) e = `and(${e}, ${PLAIN})`
    return e
}
const wideOf = (d: number): string => {
    let w = LEAF
    for (let i = 0; i < d; i++) w = `and(${w}, ${w})`
    return w
}

export const SKETCH_LEGEND =
    '`at` is a timestamp column, `ts` a timestamp literal, `id` an int column.'

export const leafSketch = (): string => LEAF

export const chainSketch = (n: number): string =>
    `e = ${LEAF}\ne = and(e, ${PLAIN})   ×${n}\n\nwith 3:\n${chainOf(3)}`

export const wideSketch = (d: number): string =>
    `w = ${LEAF}\nw = and(w, w)   ×${d}   (both children are the same object)\n\nwith 2:\n${wideOf(2)}`

export const unsharedSketch = (d: number): string =>
    `w(0) = ${LEAF}\nw(k) = and(w(k-1), w(k-1))   (a new object per call)\nw(${d})\n\nwith 2:\n${wideOf(2)}`

// m1 writes each step as its own `const`, which matters to the type checker, and
// compiles the result for SQLite too, where the timestamp must be a type error.

/** `const` lines for steps 1..n, eliding the middle when n > 3. */
function steps(n: number, line: (i: number) => string): string[] {
    const all = (from: number, to: number) =>
        Array.from({ length: to - from + 1 }, (_, k) => line(from + k))
    return n <= 3 ? all(1, n) : [line(1), '…', line(n)]
}
const compiles = (top: string) =>
    `compile(${top}, duckdb)\ncompile(${top}, sqlite)   // expected type error`

export const chainConstSketch = (n: number): string =>
    [
        `const e0 = ${LEAF}`,
        ...steps(n, i => `const e${i} = and(e${i - 1}, ${PLAIN})`),
        compiles(`e${n}`),
        n > 3 ? `\nwith 3:\n${chainOf(3)}` : `\nexpanded:\n${chainOf(n)}`,
    ].join('\n')

export const wideConstSketch = (d: number): string =>
    [
        `const w0 = ${LEAF}`,
        ...steps(d, i => `const w${i} = and(w${i - 1}, w${i - 1})`),
        compiles(`w${d}`),
        `\nwith 2:\n${wideOf(2)}`,
    ].join('\n')

export const callsConstSketch = (n: number, depth: number): string =>
    [
        `const e0 = ${LEAF}`,
        ...steps(depth, i => `const e${i} = and(e${i - 1}, ${PLAIN})`),
        `compile(e${depth}, duckdb)   ×${n}`,
        `compile(e${depth}, sqlite)   // expected type error`,
    ].join('\n')
