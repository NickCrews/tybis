# Architecture

How tybis represents queries and compiles them. The requirements this design answers are in
[requirements.md](./requirements.md); the measurements that led to it are in
[research/op-compilation-experiments.md](./research/op-compilation-experiments.md).

There are three layers:

- **the IR**: plain-data nodes, built from op definitions;
- **the dataframe API**: `VExpr` and `Relation` wrappers whose methods build nodes and track types;
- **compilers**: immutable values made of rules and lowerings.

The IR and the compilers are the core of the library. They are what let a query be stored,
inspected and rewritten, a new op ship with its own rules, and a new target be a list of rules.
The dataframe API is a typed front end that builds the IR.

That front end is more than syntax sugar. Method chaining is sugar: a free function that built the
same node would be equivalent. Typed construction is not: schemas, dtypes and requirement tokens
exist only in the static types the builders compute, never in the nodes. A tree that was not built
through the front end, such as one read from JSON, has no static schema, and its tokens are `string`.
New ops should be added as functions first, with a method only where autocomplete on a core type
is worth it.

## IR

Source: [`packages/tybis/src/ir.ts`](../packages/tybis/src/ir.ts).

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
    type: (args: { left: IVOp; right: IVOp }) => ({ dtype: ..., dshape: ... }),
    meta: { description: '...' },
})
Add.make({ left, right }) // a frozen node; `type` runs here and throws on invalid input
```

`defineROp` is the same for relational ops, with `schema` in place of `type`. `meta` holds a description
and flags that the relation methods read, such as `aggregate` (valid in `agg()` or under a window) and
`ranking` (valid only under a window). `NodeOf<typeof Add>` is the node type, with typed `args`.

The core ops are exported as `ops` from `tybis`. Kinds from other packages should be scoped (`'@acme/cov'`);
nothing enforces this.

## Dataframe API

Sources: [`packages/tybis/src/value`](../packages/tybis/src/value) and
[`packages/tybis/src/relation`](../packages/tybis/src/relation). The reference is in [dataframe-api.md](./dataframe-api.md).

`VExpr` and `Relation` wrap a node (`expr.toOp()`, `relation._op`) and add methods. Their type parameters are:

- `VExpr<DT, DS, R>`: data type, data shape, and requirement tokens;
- `Relation<S, R>`: schema and requirement tokens.

The data type, shape and schema parameters answer "is this a valid query?": dtype compatibility,
aggregates only where allowed, column names. Rules that depend on context (aggregates only in `agg()`,
windows only in `derive()` and `select()`) are checked at runtime when the relation is built.

`R` answers "which compilers can run it?".

## Requirement tokens

Source: [`packages/tybis/src/req.ts`](../packages/tybis/src/req.ts).

Each expression and relation carries, in its static type only, a union of string tokens:

```
R = own kind | `dtype:${typecode}` of its output | R of each child
```

For example, `t.filter(r => r.ts.gt(lit(new Date())))` has tokens like
`'from' | 'filter' | 'gt' | 'col_ref' | 'lit' | 'dtype:timestamp' | 'dtype:boolean' | ...`.
A table requires the `dtype:` token of every column, since `SELECT *` returns them.

Builders compute `R` as the tree is built, so op authors don't thread it by hand, and
`ReqOf<typeof query>` shows it. The union can over-approximate (a rewrite can remove an op and leave its token), which is safe.

A compiler's type lists the tokens it supports (`SUPPORTS`). `CompileCheck<R, C>` is
`Exclude<R, Supported>`: if anything is left, the argument's type is intersected with
`{ error: 'cannot compile: <tokens>' }`, which TypeScript prints in the error. The check costs the same at any depth.

If `R` is `string` (a tree from a helper with a plain parameter type, or from JSON), the static
check passes and the compiler checks at runtime. `canCompile(tree, compiler)` is a type guard that
narrows such a tree to one `compile` accepts.

Tokens are one flat namespace, so other capabilities fit without new machinery: an op can add
`'nondeterministic'` to its tokens, and a compiler that doesn't list it rejects the tree.

What this cannot check statically: conditions on the shape of a subtree, such as "this backend
can add two scalars but not two columns". Those are rules' runtime `when` guards.

## Compilers

Source: [`packages/tybis/src/compilers/rules.ts`](../packages/tybis/src/compilers/rules.ts).

```ts
const repr = ruleKit<string, {}>() // fixes the output and target types
const reprCompiler = repr.compiler({
    name: 'repr',
    target: {},
    dtypes: ALL_TYPECODES,
    rules: [
        repr.on(ops.Add, (op, c) => `(${c.compile(op.args.left)} + ${c.compile(op.args.right)})`),
    ],
    lowerings: [],
})
compile(expr, reprCompiler)
```

- A compiler is `{ name, target, dtypes, rules, lowerings, finish }`. Its supported tokens are
  the kinds of its rules and lowerings plus its dtypes, derived in the type from the same values the runtime uses.
- `on(OpDef, emit, when?)` makes a rule. `emit` gets the node with typed `args` and
  `c.compile` for children.
- For a node, `compile` uses the last rule for its kind whose `when` accepts it, so a later rule overrides
  an earlier one and guarded rules provide fallbacks.
- `extend(base, { name, rules, dtypes?, target? })` returns a new compiler with rules appended. Nothing is
  mutated or registered globally, so compilers tree-shake and two can coexist in one program.
- A **lowering** `{ kinds, lower(node) }` rewrites the whole tree before the rules run. The kinds it lists
  count as supported.
- `target` holds configuration that doesn't change what can be compiled, such as identifier quoting and placeholders.
  Make a separate compiler value per dialect or version instead.

### SQL

Source: [`packages/sql-compiler/src`](../packages/sql-compiler/src).

- `sqlKit` is the rule kit for SQL. Rules return `Sql`, an array of string fragments and `Param`s, so
  parameters travel with their fragment; `finish` (`finalize`) numbers them for the target's placeholder style.
- `ANSI_RULES` cover every core value op; a type-level assertion next to the list fails if a core op has no rule.
- `sqlPlanner` is a lowering that merges chains of relational ops into `sql_select` nodes, one per
  SELECT level, starting a new level when SQL cannot express an op in the current one (a filter after
  a group, a window after a limit, and so on). Non-table inputs become CTEs in one `WITH`.
  A chain may start at a source op other than `from`, such as `mem_table` or `parquet_file`: the planner
  keeps it as the level's `leaf` arg, and the dialect's rule for it emits the FROM item. Only `duckdbSql`
  has rules for `csv_file` and `parquet_file`, so the other dialects reject them by their tokens.
- `SqlTarget.castType` names the type a `mem_table` column is cast to, since its literals only say a
  value is a string, a number or NULL. SQLite has none: its literals already have the right storage class.
- `sqlDialect(name, target, overrides)` builds a dialect from the ANSI rules, the planner and the overrides.
  `duckdbSql`, `postgresSql`, `mysqlSql` and `sqliteSql` are built this way.
- `RawSql` (`sql(text, dtype, dshape)`) is an op only the SQL compilers handle.

### PRQL

Source: [`packages/prql-compiler/src`](../packages/prql-compiler/src).

`prqlCompiler` is built from `PRQL_RULES` with `prqlKit`. It has no rules for semi and anti joins or
subqueries, so `toPrql` of a relation that uses one is a type error. It reads `csv_file` and `parquet_file` through
DuckDB's `read_csv` and `read_parquet` in an s-string, so the PRQL it emits for those runs only on DuckDB.

## Extending

|                  | core compiler                                        | 3rd-party compiler             |
| ---------------- | ---------------------------------------------------- | ------------------------------ |
| **core op**      | core rules                                           | the compiler package's rules   |
| **3rd-party op** | the op package ships rules; users `extend` with them | one `on(Op, ...)` and `extend` |

A 3rd-party op is a `defineVOp` call plus a builder function that returns a `VExpr` with the right
tokens; [`u3-ecosystem.test.ts`](../packages/experiments/implementations/00-current/u3-ecosystem.test.ts) has all four cases.

## Not built yet

- **Parsing JSON back into nodes.** A `parse(json, registry)` that rebuilds every node through its
  definition, rejects unknown kinds, and returns a tree whose tokens are every kind in the registry,
  for `canCompile` to narrow.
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
