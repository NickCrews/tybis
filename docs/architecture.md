# Architecture

How tybis represents queries and compiles them. The requirements this design answers are in
[requirements.md](./requirements.md); the measurements that led to it are in
[research/op-compilation-experiments.md](./research/op-compilation-experiments.md).

There are three layers:

- **the IR**: plain-data nodes, built from op definitions;
- **the dataframe API**: `VExpr` and `Relation` wrappers whose methods build nodes and track types;
- **compilers**: immutable values made of rules and lowerings.

In `packages/core/src`, the IR, data types, requirement tokens, op definitions and compiler
machinery are in `ir/`, and the user API is in `dataframe/`. The dataframe API imports `ir/`;
`ir/` never imports the dataframe API or the package entry point, and a lint rule
(`no-restricted-imports` in `.oxlintrc.json`) enforces this, tests included.

The IR and the compilers are the core of the library. They are what let a query be stored,
inspected and rewritten, a new op ship with its own rules, and a new target be a list of rules.
The dataframe API is a typed front end that builds the IR: its functions check and convert
their arguments' types, and leave validation and query rewriting to `ir/`.

That front end is more than syntax sugar. Method chaining is sugar: a free function that built the
same node would be equivalent. Typed construction is not: requirement tokens exist only in the
static types the builders compute, never in the nodes. Static dtypes, shapes and schemas come from
the op definitions (see [Static types](#static-types)), so `Add.make(...)` called directly has the
same static dtype as `a.add(b)`. A tree that was not built in TypeScript, such as one read from
JSON, has no static schema, and its tokens are `string`.
New ops should be added as functions first, with a method only where autocomplete on a core type
is worth it.

## IR

Source: [`packages/core/src/ir/ir.ts`](../packages/core/src/ir/ir.ts).

A node is a frozen plain object:

```ts
interface NodeBase {
    kind: string // 'add', 'filter', '@stats/cov'
    args: { [name: string]: unknown } // child nodes and JSON values
}
interface IVOp extends NodeBase {
    dtype: DataType // value ops
    dshape: 'scalar' | 'columnar'
}
interface IROp extends NodeBase {
    schema: Schema // relational ops
}
```

- `args` holds every input of the op: child nodes, and JSON values such as a column name or a sort
  direction. A child node may sit directly in `args` or inside arrays and plain objects there.
  `childNodes` finds them by shape (`isVOp`/`isROp`: a `kind` and `args`, plus a valid `dtype` and
  `dshape`, or a `schema`), so generic code (`childNodes`, `walkVOp`, serializers, rewrites) can walk
  any tree without knowing its ops. Everything in `args` that is not a node must be JSON.
- `JSON.stringify(node)` is a complete serialization.
- Value and relational ops share one base, so one compiler machinery handles both.
- Nodes are compared structurally, never with `instanceof`, so duplicate copies of the package interoperate.

An op is declared once:

```ts
export const Add = defineVOp({
    kind: 'add',
    args: arg.object({ left: arg.vop(), right: arg.vop() }),
    type: a => ({
        dtype: highestDataType(dtypeOf(a, 'left'), dtypeOf(a, 'right')),
        dshape: highestDataShape(dshapeOf(a, 'left'), dshapeOf(a, 'right')),
    }),
    meta: { description: '...' },
})
Add.make({ left, right }) // a frozen node; `args` is checked and `type` runs here, and any throws
```

`type` is a function from the args to the node's dtype and shape. Instead of `type`, an op can give
`dtype` and `dshape`, each a constant, a function of the args, or a rule from
[`typefn.ts`](../packages/core/src/ir/typefn.ts), eg `dtype: DTBoolean()`.
`args` is a schema for the args, and the args type of `make`, of these functions and of
`NodeOf` is inferred from it. `defineROp` is the same for relational ops, with `schema`, a constant or
a function of the args, in place of `type`. `meta` holds a description
and the flags `aggregate` (valid in `agg()` or under a window) and `ranking` (valid only under a window).
Its type is kept literal, so `Sum.meta.aggregate` is `true` in the type. Meta stays on the definition,
not on nodes. `NodeOf<typeof Add>` is the node type, with typed `args`.

### Static types

A node's static dtype, shape or schema follows from the static types of its args. Each op's rule
for it is written once, in its definition, in one of two forms.

**A `type` or `schema` function.** TypeScript makes the arrow generic in its args, bounded by the
args schema, so its return type is a function of the args' types. Reading `a.left.dtype` would give
the bound, `DataType`; the helpers in [`argtypes.ts`](../packages/core/src/ir/argtypes.ts) (`dtypeOf`,
`dshapeOf`, `schemaOf`, `argOf`, `exprsSchema`, `extendSchema`) keep the arg's own type. Functions
such as `highestDataType` and `quotientDataType` give precise types too. The type for given args
is `ReturnType<typeof Add.type<{ left: IVOp<DTInt<32>>; right: IVOp<DTFloat<64>> }>>`, which is how
the dataframe builders type `add()`. `Add.make` is typed with the wide dtype and shape, since
TypeScript keeps a function's type parameter only when the function is passed as an argument;
`makerOf(Add, Add.type)` (`rmakerOf` for relational ops) gives a constructor typed by `type`, which
`ops` exports as `add`. This is the form for third-party ops:
[`thirdparty-op.test.ts`](../packages/core/src/thirdparty-op.test.ts) defines one from the public
exports.

A function returning a type computed by a deep conditional type, such as `QuotientDataType`,
should keep its declared bound simple, as `AsNumeric<...>` does for `quotientDataType`: checking a
wrapped result (eg `{ ...dtype, nullable: true }`) against `DataType` otherwise expands every branch
of the conditional, which can triple the typecheck time of a package.

**A constant or a rule.** A constant spec gives its own type and a plain function gives its
return type. The rules in [`typefn.ts`](../packages/core/src/ir/typefn.ts), eg
`highestDtypeOf('left', 'right')`, `shapeOf('operand')` or `exprSchemaOf('keys', 'aggs')`, are
runtime functions that also carry a type-level function of the args, so `make` itself gives a
precise type. A rule that needs a check its arg schema cannot express takes it as a last argument,
or through `withCheck`.

A rule has two parts: a selector, which reads the op's inputs from the type of its args (eg the
dtypes of `left` and `right`, as a union), and a core, a type-level function of those inputs (eg
`HighestDtypeOf`). `make` applies both. A definition exposes its rules in the type-only member
`~rules`, and the dataframe builders apply an op's core to the inputs they already hold, eg
`RuleOut<typeof ops.Eq, 'dshape', DS | InferDataShape<O>>`.

A few builders state a type directly where the op's rule only passes one through, so the type
can pick an expression class or keep `Relation` covariant: `filter`, `sort`, `take`, `semiJoin`
and `antiJoin` keep `S`, and date shifts and `.over()` keep the operand's dtype. A shape not known
statically, `DataShape`, counts as columnar, as in `HighestDataShape`.
[`dataframe/rules.test.ts`](../packages/core/src/dataframe/rules.test.ts) checks that each builder's
result has the type of the node its op makes, and
[`ir/typefn.test.ts`](../packages/core/src/ir/typefn.test.ts) that each rule's static type matches
what it computes at runtime.

Some checks need the definitions of a node's children, eg `Window` checks that its function is an
aggregate or a ranking op. A node holds only its kind, so `make(args, ops?)` looks the kind up in an
op set: the one given, or the default op set (below) if none is.

The core ops are defined in `ir/ops/` and exported as `ops` from `@tybis/core`. Kinds from other packages should be scoped (`'@acme/cov'`);
nothing enforces this.

### Args schemas

Source: [`packages/core/src/ir/args.ts`](../packages/core/src/ir/args.ts).

An op's `args` is any [Standard Schema](https://standardschema.dev) v1, the interface that zod, valibot,
arktype and others implement, so a package that defines ops can use its own validation library. The
core ops use a small kit exported as `arg`, so the core has no dependencies: `string()`, `int()`,
`literal(...)`, `optional()`, `array()`, `record()`, `object()` (which rejects unknown keys),
`union()`, `custom(guard)`, `dtype(...typecodes)`, `schema()`, and the node slots `vop(...typecodes)`,
`rop()` and `nodeOf(def)`.

A node slot checks only that its value is a node of the right sort, kind or dtype, never the node's
subtree, since every node was checked when it was made. That keeps building and parsing a tree linear
in its size. A schema from another library should do the same, eg `z.custom<IVOp>(isVOp)` rather than
a recursive node schema.

The schema checks each arg on its own; checks that relate args to each other, such as dtype
compatibility, stay in the `dtype`, `dshape` or `schema` functions.

### Parsing

Source: [`packages/core/src/ir/parse.ts`](../packages/core/src/ir/parse.ts).

`parse(value, ops)` rebuilds a tree from untrusted data, such as `JSON.parse` of a stored query:

```ts
const tree = parse(JSON.parse(body), CORE_OPS)
if (!supports(tree, sqliteSql)) throw new Error('unsupported query')
compile(tree, sqliteSql)
```

- It walks children first with an explicit stack, so depth is not limited by the call stack.
- Every node's kind must be in `ops`, so `withoutOps(CORE_OPS, 'scalar_subquery')` rejects subqueries.
- Each node is rebuilt with its definition's `make`, which checks its args schema and computes its dtype and dshape, or its schema.
- The `dtype` and `dshape`, or `schema`, stored in each node must equal what `make` computes, column order
  included; a node has no other keys.
- An object that `childNodes` would find (`isNode`) is rebuilt as a node, so no node reaches a slot unchecked.
- Errors are `ParseError`s whose `path` locates the problem, eg `$.args.source.args.n`.

Its result's requirement tokens are every kind in `ops` and every dtype, so `compile` accepts it only
for a compiler that supports all of them; `supports` narrows it for the others.

### Op sets

Source: [`packages/core/src/ir/opset.ts`](../packages/core/src/ir/opset.ts).

An `OpSet` is a frozen value holding op definitions with distinct kinds, known at runtime and in the type:

```ts
CORE_OPS.kinds // ['int_literal', ..., 'anti_join']
CORE_OPS.defs.sum // the Sum definition
getOp(CORE_OPS, kind) // lookup by any string; undefined if absent
const statsOps = opSet(CORE_OPS, Cov) // add ops; throws if two have the same kind
const noSubqueries = withoutOps(CORE_OPS, 'scalar_subquery', 'in_subquery')

type K = OpKindsOf<typeof statsOps> // every kind, as a union
type N = NodesOf<typeof statsOps> // every node type, to switch on by kind
type Aggs = KindsWithMeta<typeof CORE_OPS, { aggregate: true }> // 'count' | 'sum' | ...
```

`CORE_VOPS`, `CORE_ROPS`, `CORE_SOURCE_ROPS` (the leaves) and `CORE_OPS` are the core sets.
`BuiltinVOp`, `BuiltinROp` and `SourceROp` are `NodesOf` of them, and the SQL planner's lowering
lists the kinds of `CORE_ROPS` without the leaves, so a new core op is added in one place. A test checks that `CORE_OPS` has every definition exported as `ops`.

`defineVOp` and `defineROp` also add each op to the default op set, `defaultOps()`, which `make`
uses when it is given no set. This is what lets a third-party aggregate go under a window built by
the core's `.over()`, which cannot know about it. A later definition of a kind replaces the earlier
one, so a package loaded twice or a module reloaded does not throw. `defaultOps()` returns an
immutable snapshot, and its kinds are `string` in the type. Pass an explicit set to `make` to check
a tree against exactly the ops you allow.

Removing an op from a set does not stop the dataframe API from building it; what a compiler can
run is decided by its supported tokens.

### The shape of a query

The nodes of a query form a directed acyclic graph. Relational ops come in three shapes:

- **Leaves** read no relation. They are the sources of [dataframe-api.md](./dataframe-api.md#sources):
  `from` (a table), `unbound_relation` (a `relation()` placeholder), `mem_table`, `csv_file` and `parquet_file`.
- **Single-input ops** read one relation, in `args.source`: `filter`, `derive`, `select`, `group`,
  `sort` and `take`. A method chain builds a run of these.
- **Joins** read two, in `args.left` and `args.right`: `join`, `semi_join` and `anti_join`.

Value ops can hold a relation too: `scalar_subquery` and `in_subquery` hold one in `args.relation`.

A node can be reached along more than one path. In `t.join(t, ...)`, both sides are the same node.
Code that rewrites or plans a query visits each node once, so sharing survives it: `rewrite()` in
`ir/replace.ts`, which `replace()` and `canonicalIds()` use, rebuilds each node once, and the SQL planner writes a shared input as one CTE. `JSON.stringify` writes a shared node
once per path, so a query read back from JSON is a tree with the sharing lost.

Identity that must survive JSON is stored in args instead. A placeholder's `id` is a random UUID, and a
table's `path` names it, so `replace()` finds both in a copy of a query. `canonicalIds()` renumbers
placeholder ids `$0`, `$1`, ... so that two queries built the same way have the same JSON. Both are thin
wrappers over IR functions, `replaceROps()` and `canonicalizeIds()`, which take and return ops.
Likewise `relation()` calls `unboundRelation()`, which makes the random id, and `memTable()` calls
`MemTable.make()` (in `ir/ops/memtable.ts`). `MemTable.make()` takes either its stored args, one literal
op per cell, or `{ data, schema? }` with rows or columns of JS values, which it checks and converts.

## Dataframe API

Source: [`packages/core/src/dataframe`](../packages/core/src/dataframe). The reference is in [dataframe-api.md](./dataframe-api.md).

`VExpr` and `Relation` wrap a node (`expr.toOp()`, `relation._op`) and add methods. Their type parameters are:

- `VExpr<DT, DS, R>`: data type, data shape, and requirement tokens;
- `Relation<S, R>`: schema and requirement tokens.

The data type, shape and schema parameters answer "is this a valid query?": dtype compatibility,
aggregates only where allowed, column names. Rules that depend on context (aggregates only in `agg()`,
windows only in `derive()` and `select()`) are checked at runtime when the relation is built.

`R` answers "which compilers can run it?".

## Requirement tokens

Source: [`packages/core/src/ir/req.ts`](../packages/core/src/ir/req.ts).

Each expression and relation carries, in its static type only, a union of string tokens:

```
R = own kind | `dtype:${typecode}` of its output | R of each child
```

For example, `t.filter(r => r.ts.gt(lit(new Date())))` has tokens like
`'from' | 'filter' | 'gt' | 'col_ref' | 'lit' | 'dtype:timestamp' | 'dtype:boolean' | ...`.
A table requires the `dtype:` token of every column, since `SELECT *` returns them.

Builders compute `R` as the tree is built, so op authors don't thread it by hand, and
`ReqOf<typeof query>` shows it. The union can over-approximate (a rewrite can remove an op and leave its token), which is safe.

A compiler's type lists the tokens it supports (`SUPPORTS`). `SupportCheck<R, C>` is
`Exclude<R, Supported>`: if anything is left, the argument's type is intersected with
`{ error: 'cannot compile: <tokens>' }`, which TypeScript prints in the error. The check costs the same at any depth.

If `R` is `string` (a tree from a helper with a plain parameter type, or from JSON), the static
check passes and the compiler checks at runtime. `supports(tree, compiler)` is a type guard that
narrows such a tree to one `compile` accepts.

Tokens are one flat namespace, so other capabilities fit without new machinery: an op can add
`'nondeterministic'` to its tokens, and a compiler that doesn't list it rejects the tree.

What this cannot check statically: conditions on the shape of a subtree, such as "this backend
can add two scalars but not two columns". Those are rules' runtime `when` guards.

## Compilers

Source: [`packages/core/src/ir/compilers/rules.ts`](../packages/core/src/ir/compilers/rules.ts).

```ts
const repr = ruleKit<string, {}>() // fixes the output and options types
const reprCompiler = repr.compiler({
    name: 'repr',
    options: {},
    dtypes: ALL_TYPECODES,
    rules: [
        repr.on(ops.Add, (op, c) => `(${c.compile(op.args.left)} + ${c.compile(op.args.right)})`),
    ],
    lowerings: [],
})
compile(expr, reprCompiler)
```

- A compiler is `{ name, options, dtypes, rules, lowerings, finish }`. Its supported tokens are
  the kinds of its rules and lowerings plus its dtypes, derived in the type from the same values the runtime uses.
- `on(OpDef, emit, when?)` makes a rule. `emit` gets the node with typed `args` and
  `c.compile` for children.
- For a node, `compile` uses the last rule for its kind whose `when` accepts it, so a later rule overrides
  an earlier one and guarded rules provide fallbacks.
- `extend(base, { name, rules, dtypes?, options? })` returns a new compiler with rules appended. Nothing is
  mutated or registered globally, so compilers tree-shake and two can coexist in one program.
- A **lowering** `{ kinds, lower(node) }` rewrites the whole tree before the rules run. The kinds it lists
  count as supported.
- `options` holds configuration that doesn't change what can be compiled, such as identifier quoting and placeholders.
  Make a separate compiler value per dialect or version instead.

### SQL

Source: [`packages/sql/src`](../packages/sql/src).

- `sqlKit` is the rule kit for SQL. Its options are a `SqlSyntax`: the placeholder style, identifier
  quoting, and `compileDtype`, the dialect's type for a dtype as written in `CAST(x AS <type>)`. Rules
  return `Sql`, an array of string fragments and `Param`s, so parameters travel with their fragment;
  `finish` (`finalize`) numbers them for the dialect's placeholder style.
- `ANSI_RULES` cover every core value op; a type-level assertion next to the list fails if a core op has no rule.
- `sqlPlanner` is a lowering that turns the relational DAG into `sql_select` nodes, one per SELECT level.
  From the root, it follows `source` back through single-input ops to a leaf or a join, and merges that
  run into as few levels as SQL allows. An op starts a new level when SQL cannot express it in the current
  one: a filter after a group, a window after a limit, and so on. A join's inputs are planned the same
  way, and a node reached twice is planned once.
- A level's `input` arg says where it reads its rows from, as one of four kinds, and the emitter has one
  implementation of the same interface for each: the levels it reads, and its FROM clause.
    - `leaf`: a source op, which the dialect's rule for its kind emits. `ANSI_RULES` cover `from` (a quoted
      table name) and `mem_table`; only `duckdbSql` adds `csv_file` and `parquet_file`; no dialect has
      `unbound_relation`. So a dialect rejects a leaf it cannot read by its token, like any other op.
    - `level`: the previous level.
    - `join`: two levels, aliased `l` and `r`, joined `ON` a predicate.
    - `exists`: a semi or anti join, which reads its left level and adds `[NOT] EXISTS (...)` on its right
      one to the WHERE clause.

    The emitter writes every level that another reads as a CTE, all in one `WITH`, unless it is a bare
    table, and reads a shared one from both places.

- A `mem_table` is a `UNION ALL` of literal rows, with each column cast to `compileDtype` of its dtype,
  since a literal only says whether a value is a string, a number or NULL. `ANSI_SYNTAX` has the standard
  types, which Postgres uses; DuckDB, MySQL (whose `CAST` takes fewer names, eg `SIGNED`) and SQLite (its
  storage classes, eg `TEXT` for dates) have their own.
- `sqlDialect(name, syntax, overrides)` builds a dialect from the ANSI rules, the planner and the overrides.
  `duckdbSql`, `postgresSql`, `mysqlSql` and `sqliteSql` are built this way.
- `RawSql` (`sql(text, dtype, dshape)`) is an op only the SQL compilers handle.

### PRQL

Source: [`packages/prql/src`](../packages/prql/src).

`prqlCompiler` is built from `PRQL_RULES` with `prqlKit`, with no lowering: a PRQL pipeline is
already a run of single-input steps. A join's inputs are written inline as parenthesized pipelines, so a
shared input is written once per side.

It has no rules for semi and anti joins, subqueries or `unbound_relation`, so `toPrql` of a relation that uses one
is a type error. A `mem_table` becomes a relation literal, `from [{...}, ...]`. `csv_file` and
`parquet_file` call DuckDB's `read_csv` and `read_parquet` in an s-string, since PRQL's own functions take
no schema, so the PRQL emitted for them runs only on DuckDB.

## Extending

|                  | core compiler                                        | 3rd-party compiler             |
| ---------------- | ---------------------------------------------------- | ------------------------------ |
| **core op**      | core rules                                           | the compiler package's rules   |
| **3rd-party op** | the op package ships rules; users `extend` with them | one `on(Op, ...)` and `extend` |

A 3rd-party op is a `defineVOp` call plus a builder function that returns a `VExpr` with the right
tokens; [`u3-ecosystem.test.ts`](../packages/experiments/implementations/00-current/u3-ecosystem.test.ts) has all four cases.

## Not built yet

- **Wire versioning.** A `version` and `migrate` per op definition, applied by `parse`.
- **Lowerings shipped by ops**, with output tokens inferred from the builders inside them, so a 3rd-party
  op that lowers to core ops compiles on every compiler with no glue. The `g-summaries` experiment has a prototype.
- **A typed way back from a tree to a `Relation`**, given its schema, so a parsed tree regains a static
  schema and the relation methods.
- **A public accessor for a relation's node.** `Relation` exposes it only as the internal `_op`.
- **Free-function builders for relational ops**, so relational ops can be extended like value ops.
- **`.pipe(fn)`** to use 3rd-party functions inside a method chain.
- **Execution**: a backend as a compiler plus a client, `execute(relation, backend): Promise<rows>`.

## Open questions

- **Hover noise.** Every hover shows `R`, which for a real query has 20 to 40 tokens.
- **Dtype token granularity.** Tokens are per typecode (`dtype:int`), not per size or nullability.
- **Merging expressions and nodes** into one object would remove the `toOp()` step but tie the dataframe API to the wire format.
