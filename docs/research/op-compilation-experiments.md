# Op-compilation experiments: findings

[`packages/experiments`](../../packages/experiments) runs several designs for compiling ops through the
same use cases and measurements. This note records what they showed. The design that came out of it,
G's, is now in the library and described in [architecture.md](../architecture.md); the requirements
are in [requirements.md](../requirements.md).

The designs:

- **B, kind sets**: each node's type carries a phantom union of the op kinds in its subtree.
- **D, handler exhaustiveness** (archived): a recursive conditional type collects every kind in the tree.
- **E, open registry** (archived): compilers are global registries extended through declaration merging.
- **F, predicate rules**: an op's type is its whole subtree; rules have type predicates, checked by walking the tree type.
- **G, summaries**: plain-data IR, a phantom union of capability tokens (kinds and dtypes) per node, compilers as values.

## What the experiments showed

### Type-check cost

A benchmark generated stress files and type-checked each one on its own. The
octo scenarios used F's original 15-dialect stress rules. The experiments package's
m1 measurement (`pnpm --filter @tybis/experiments measure`) has since replaced the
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

G uses that form, and so does tybis.

### Bundle size

An esbuild bundle of `tybis`, as it was before G, running a `table().filter()` is 4.5 KB gzipped.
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

## Methods or functions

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
