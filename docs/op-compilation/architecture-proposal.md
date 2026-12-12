# Op compilation: findings from experiments B–G and a proposed architecture

This is a research note. It summarizes what the op-compilation experiments showed,
and proposes a design for the IR, the compiler API and the user-facing expression
API, measured against [the PRD](./prd.md). The experiments live in
[`packages/experiments`](../../packages/experiments), which runs each approach
through the same use cases and serves a comparison site.

## TL;DR

1. **Make the IR plain data.** `{ kind, dtype, dshape, args, params }` for values,
   `{ kind, schema, args, params }` for relations. Ops are declared with
   `defineOp({ kind, slots, type, meta })`. `JSON.stringify(node)` is the wire format.
2. **Put a summary in the static type, not the tree.** Each node carries a phantom
   union `Req` of capability tokens (`'add' | 'col' | 'dtype:timestamp' | …`), built
   up by the builder functions at construction. Dialect safety is one
   `Exclude<Req, Supported>`. Type-check cost stays flat however big or deep the tree
   gets, and the check holds at any depth.
3. **Compilers are immutable values; `compile(tree, compiler)` is a free function.**
   A compiler is `{ name, target, dtypes, rules, passes }`, where `rules` come from
   `on(OpDef, emit, when?)`. Derive one with `extend(base, …)`. Use one compiler value
   per dialect or version rather than one value whose type depends on the target.
4. **Make lowering passes typed and let op packages ship them.** A pass's output
   tokens are inferred from the builder calls inside it. A 3rd-party op that ships a
   lowering to core ops then works on every compiler with no glue. This is the
   biggest lever on the expression problem.
5. **Use methods for the core API, with plain functions underneath and `.pipe()` for
   extensions.** Every op is an exported function; methods are one-line sugar over
   it. Don't go functional for bundle size: the whole library plus a SQL dialect is
   8 KB gzipped today.

[`implementations/g-summaries`](../../packages/experiments/implementations/g-summaries)
is a working prototype of all five points. Its use-case tests cover both axes of the
expression problem, the SQLite/timestamp case, lowering, relations, and a JSON round-trip
through a database with a wire-version migration.

## What the experiments showed

### Type-check cost

A benchmark generated stress files and type-checked each one on its own. The
octo scenarios used F's original 15-dialect stress rules. The experiments package's
m1 measurement (`pnpm --filter tybis-experiments measure`) has since replaced the
benchmark, running chain, wide and repeated-call scenarios against every implementation.

| scenario                                               | F check time        | G check time |
| ------------------------------------------------------ | ------------------- | ------------ |
| octo depth 3 (8-ary op nested, ×10 calls, 15 dialects) | 0.21 s              | 0.39 s       |
| octo depth 4                                           | 0.67 s              | –            |
| octo depth 5 (the existing F-stress)                   | 5.3 s               | 0.31 s       |
| octo depth 6                                           | 35 s                | 0.41 s       |
| octo depth 10                                          | –                   | 0.31 s       |
| octo depth 20                                          | –                   | 0.51 s       |
| chain of 50 distinct ops                               | 0.12 s, **unsound** | 0.29 s       |
| chain of 200                                           | –                   | 0.31 s       |
| chain of 1000                                          | –                   | 0.45 s       |
| chain-50 compiled 1000 times                           | –                   | 0.41 s       |

G's ~0.3 s floor is mostly the cost of checking G's core module itself. Instantiation
counts for G grow by about 5 per added node and about 2 per added `compile()` call.

### F is unsound past depth 16

F's `UnhandledOps` decrements a depth counter, and at zero returns `never`, which
means "everything handled". A timestamp literal 17 levels down compiles against sqlite
with no type error (m1's `chain-20` shows the same). Seventeen levels is not deep: one long
arithmetic expression inside a filter inside a few relational ops gets there. Any
approach that walks the tree type has to choose between a cap (unsound) and no cap
(exponential or "excessively deep" errors). So the tree walk itself is the problem,
whatever its tuning.

### Error messages

The `..._proof: [...] extends [never] ? [] : [error: Msg]` rest-parameter trick used in
E and F reads well when you hover in an IDE. From `tsc` or CI, though, the whole
message is `Expected 3 arguments, but got 2`. Intersecting the _tree_ parameter with
`{ error: Msg }` instead gives:

```
Property 'error' is missing in type 'NumExpr<...>' but required in type
'{ error: "sqlite cannot compile: dtype:timestamp"; }'.
```

G uses that form. It's worth adopting whatever else changes.

### Bundle size

An esbuild bundle of today's `tybis` running a `table().filter()` is 4.5 KB gzipped.
Adding `DuckDbSqlCompiler` brings it to 8.0 KB. Tree-shaking individual ops (R24) is
not a constraint that should shape the API. What actually needs to be shakeable is
dialects, so a user who imports only sqlite doesn't pay for postgres. Compilers as
separate values give that for free.

## How each earlier approach fares

- **B (phantom kind union)** had the right type-level idea: thread a union upward
  through constructors so the compile check is a set operation. It tracked only kinds,
  though, so it could not express "sqlite has no timestamp". Each op class also had to
  thread the union through its own generics.
- **D (structural `AllKindsOf`)** and **E (declaration merging)** both walk the tree
  type with a depth cap, so they have the same soundness/cost problem as F. E also
  needs `register()` side effects and global interface augmentation, which break
  tree-shaking and rule out two different op sets in one program.
- **F (predicate rules + structural walk)** had the right _runtime_ idea: rules as
  data, multiple rules per kind, runtime guards, targets as config. Its static side
  (checking each rule's `Supported` against the full tree type, filtered by target
  type) is the expensive and unsound part.

G is B's type-level idea plus F's runtime idea. It adds two things: tokens for dtypes
(and potentially any other capability), and builders that compute the summary so op
authors don't thread it through generics by hand.

## Proposed architecture

### IR

```ts
interface NodeBase<R extends string> {
    kind: string // 'add', '@stats/cov'
    args: { [slot: string]: Node | { [name: string]: Node } }
    params: { [k: string]: Json }
    [REQ]?: R // phantom
}
interface ValueNode<DT, DS, R> extends NodeBase<R> {
    dtype: DT
    dshape: DS
}
interface RelNode<S, R> extends NodeBase<R> {
    schema: S
}
```

- Value ops and relational ops share one base, so one walker, one serializer, one
  rewriter and one compiler machinery cover both. The current `IVOp`/`IROp` split
  with duck-typed `isVOp()` (which _calls_ `dtype()`) goes away.
- Every child lives in `args`, so `mapChildren`/`transform` need no per-op knowledge
  (R8). Non-child payload goes in `params`, which must be JSON.
- `defineOp({ kind, slots, type, meta })` declares an op. `slots` says what each
  child is (`'numeric'`, `'boolean'`, `'rel'`, `'values'` for a named record). That
  gives typed handler payloads (`op.args.left: ValueNode<Numeric>`) and lets `parse`
  validate the wire. `type` is the runtime type rule. `parse` always reruns it rather
  than trusting a `dtype` field on the wire.
- Because nodes are plain frozen objects, `instanceof` across duplicate package
  copies stops mattering, and `JSON.stringify` is the wire format (R4).

### Static types: summaries

Each builder returns `Expr<DT, DS, Req>`, where

```
Req = <own kind> | `dtype:${output dtype}` | Req of each child
```

The tokens are just strings in one flat namespace, so more axes (R13) need no new
machinery: an op can add `'nondeterministic'` or `'ext:pg_trgm'` to its own `Req`, and
a compiler that doesn't list the token rejects it. "No nondeterminism in materialized
views" then becomes "compile with a compiler value that doesn't list
`nondeterministic`".

Properties:

- **Cost**: constant per node and per `compile()` call (see table).
- **Sound**: no depth cap anywhere.
- **Upper bound, not exact**: `Req` may over-approximate. Constant folding can remove
  an op and leave the type alone, which is still sound. A table with a timestamp column
  requires `dtype:timestamp` even if no expression touches it, because `SELECT *` would
  return it.
- **Readable**: `ReqOf<typeof query>` is a flat union you can read on hover (R11, R22).

What G intentionally gives up compared with F: static checks on the shape of arbitrary
subtrees, such as "this backend can add two scalars but not two columns". Those become
runtime `when` guards. Constraints users need while _writing_ a query (dtype
compatibility, scalar vs columnar, aggregations only in `agg`) are already enforced at
construction by the `DT`/`DS` generics, independent of any compiler (R16). The split is:

- **construction-time types** answer "is this a valid query?";
- **capability tokens** answer "can this backend run it?";
- **runtime guards** handle the rest.

### Compiler API

```ts
const sql = ruleKit<Sql, SqlTarget>()                  // fixes Out and Target once
const ANSI = [sql.on(Add, (op, c) => sqlf`(${c.rec(op.args.left)} + ${c.rec(op.args.right)})`), …]
const duckdb = sql.compiler({ name: 'duckdb', target, dtypes: ALL, rules: ANSI })
const sqlite = extend(duckdb, { name: 'sqlite', dtypes: NO_TIMESTAMP, rules: [/* overrides */] })

compile(expr, sqlite)               // error if Req ⊄ Supported, naming the tokens
canCompile(node, sqlite)            // runtime twin; a type guard
```

- **Values, not registries.** `extend` returns a new compiler and mutates nothing, so
  there are no import-order effects (unlike E). The static `Supported` set is derived
  from the rules' op definitions plus `dtypes`, so the type and the runtime can't
  drift.
- **Exhaustiveness (R19)**: a core SQL package can assert
  `Exclude<CoreKinds, KindsOf<typeof ANSI>> = never` once, next to its rule list.
- **One compiler value per dialect/version**, e.g. `pg14` and `pg16` built with
  `extend`. F made one rule list serve every dialect by filtering on the target's
  type. That is what multiplied its cost, and choosing a value is a simpler mental
  model anyway. The runtime `target` keeps config that doesn't affect capability
  (placeholder style, quoting, pretty-printing).
- **Dispatch** is a `Map` lookup by kind. Later rules override earlier ones, and
  `when` guards pick between siblings at runtime (R14).
- **Typed lowering (R9)**: `definePass(Cov, op => sub(mean(mul(x, y)), mul(mean(x), mean(y))))`
  has type `Pass<'@stats/cov', 'sub' | 'mul' | 'mean' | 'dtype:float'>`, inferred from
  the builder calls. `lower(tree, pass)` rewrites the summary to match, and
  `withPass(compiler, pass)` refuses (statically) a pass whose output the compiler
  can't compile.
- **Output kinds**: a compiler's `Out` can be a string (repr, PRQL), a fragment array
  (SQL; keep the current `Sql = (string | Param)[]` design, because params travel
  inside fragments and a child emitted twice needs no bookkeeping), or a row set. An
  executing backend is a compiler plus a client: `execute(rel, backend):
  Promise<SchemaToJS<S>[]>`, with the same static check.
- **Relational SQL** is not a simple fold: filter/derive/group need merging into
  SELECT levels and CTEs. The existing level planner in `sql-compiler` would become a
  lowering pass from relational nodes to a `sql_select` node, then emission is a fold
  like everything else. G compiles relations to nested subqueries only, to show the
  machinery is shared; it doesn't attempt a planner.

### The expression problem, all four quadrants

|                  | core compiler                        | 3rd-party compiler                                                                                                     |
| ---------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| **core op**      | core rules                           | the compiler package's rules                                                                                           |
| **3rd-party op** | the op package's rules, via `extend` | (a) end user writes one `on(Op, …)` and `extend`s, or (b) **zero glue** if the op package ships a lowering to core ops |

Option (b) is why typed passes matter. Most extension ops (covariance, z-score,
`clamp`, date bucketing) can be expressed in core ops. If their packages ship a pass,
they compile everywhere on day one, and a compiler can still add a native rule later
for performance.

### User-facing API: methods vs functions

Recommendation: **both, layered.** Functions are the primitives; methods are sugar.

```ts
add(x, five) // the primitive; what 3rd parties write
x.add(five) // sugar: `add(this, o)`, identical type and node
x.pipe(v => cov(v, y)).add(five) // 3rd-party function inside a method chain
```

- Keep methods for core ops. Autocomplete is how people and AI find what they can do
  with a string column, and dtype-specific method sets (`StringExpr.upper`) turn
  mistakes into type errors as you type.
- Don't patch prototypes or merge declarations for extensions. Ship functions; `pipe`
  puts them in a chain. G checks that function and method forms produce identical
  types and nodes.
- As the core op count grows, consider polars-style namespaces (`r.name.str.upper()`)
  to keep method lists short. Not needed yet.
- `Relation` stays method-based. The chain is the product.

### Wire format and deserialization

`parse(json, registry)` rebuilds every node through its op definition. It rejects
unknown kinds and missing slots and recomputes types. The result's `Req` is
conservative: every kind in the registry plus every dtype. `canCompile(node, compiler)`
is a type guard that narrows it to what the compiler supports, so the wire boundary is
a checked narrowing rather than a cast (R5). Versioning (R6) would fit as a `version`
plus an optional `migrate` on each op definition, applied by `parse`; not prototyped.
Kind namespacing (R7) stays a convention (`@scope/name`). A registry can reject
duplicate kinds when it is built.

## Open questions

- **Hover noise.** `Req` shows up in every hover:
  `NumExpr<'float', 'columnar', 'col' | 'lit' | 'add' | …>`. A real query may carry 20–40
  tokens. It's last in the parameter list, but it's worth trying an opaque display
  alias on a realistic query before committing.
- **Op authoring cost (R17).** Each op is a `defineOp` plus a typed builder, about 8
  lines. The static type rule (in the builder signature) and the runtime one (in
  `type`) are written separately, as today with class generics plus `super(...)`.
  Family helpers like `arith('add')` cover the common shapes.
- **Token granularity for dtypes.** The real library's dtypes carry size and
  nullability. `dtype:int` is probably the right default granularity, with finer
  tokens (`dtype:int8`) only where a backend actually lacks them.
- **Whether `Expr` and node should merge** into one object (data as own properties,
  methods on a dtype-specific prototype). That removes the `toOp()`/`vOpToVExpr` hop,
  but it ties the user API to the wire format. Keeping them separate is the safer
  default.

## Suggested staging

1. Introduce the plain-data IR and `defineOp`, and port the core ops under the existing
   `VExpr`/`Relation` API (`toOp()` returns a node). Mechanical; no user-visible change.
2. Add the `Req` parameter to `VExpr`/`Relation` and the `compile`/`canCompile` checks.
3. Rewrite `sql-compiler` as rule lists plus a planner pass, and `prql-compiler` as
   rules.
4. Add `parse`, passes shipped by ops, and versioning.
