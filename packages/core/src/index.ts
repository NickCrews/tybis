// The dataframe API: typed builders over the IR.
export {
    Relation,
    table,
    relation,
    replace,
    canonicalIds,
    memTable,
    csvFile,
    parquetFile,
    type Replacement,
} from './dataframe/relation/index.js'
export type {
    JoinKey,
    JoinSchema,
    KeysOf,
    Nullable,
    PairJoinHow,
    SuffixClash,
} from './dataframe/relation/join.js'
export { execute } from './dataframe/execute.js'
// The IR, data types and compilers (src/ir). Nothing in it depends on the dataframe API.
export {
    type TablePath,
    type BuiltinROp,
    type JoinHow,
    type SourceROp,
    type CsvOptions,
    type ParquetOptions,
    type BackendOptions,
    type BackendOptionValue,
    unboundRelation,
} from './ir/ops/relation.js'
export { type Engine, type RowOf } from './ir/engine.js'
export { schema, schemaEquals, describeSchema, type Schema, type InferSchema } from './ir/schema.js'
export { replaceROps, canonicalizeIds, rewrite } from './ir/replace.js'
export {
    type MemTableArgs,
    type MemTableDefinition,
    type MemTableData,
    type MemTableRows,
    type MemTableColumns,
    type InferSchemaFromJs,
} from './ir/ops/memtable.js'
export {
    supports,
    compile,
    rootNode,
    extend,
    ruleKit,
    type AnyOpDef,
    type Compilable,
    type Compiler,
    type Ctx,
    type KindsOf,
    type LoweredKindsOf,
    type Lowering,
    type ResultOf,
    type Rule,
    type TypecodeReq,
} from './ir/compilers/base.js'
export * as ops from './ir/ops/index.js'
export {
    REQ,
    SUPPORTS,
    type HasReq,
    type HasSupports,
    type ReqOf,
    type ReqOfRecord,
    type DtReq,
    type AnyDtReq,
    type SupportedOf,
    type Unsupported,
    type SupportCheck,
} from './ir/req.js'
export {
    defineVOp,
    defineROp,
    isNode,
    isVOp,
    isROp,
    childNodes,
    type IVOp,
    type IROp,
    type Node,
    type NodeBase,
    type NodeOf,
    type VOpDef,
    type ROpDef,
    type VOpNode,
    type ROpNode,
    type Json,
    type OpMeta,
    type FromArgs,
} from './ir/ir.js'
export { type BuiltinVOp } from './ir/ops/value.js'
export { type IntervalParts, type IntoDecimalLiteralValue } from './ir/ops/lit.js'
export { CORE_OPS, CORE_VOPS, CORE_ROPS, CORE_SOURCE_ROPS, type BuiltinOp } from './ir/ops/core.js'
export {
    opSet,
    defaultOps,
    withoutOps,
    hasOp,
    getOp,
    type OpSet,
    type OpsOf,
    type OpKindsOf,
    type NodesOf,
    type KindsWithMeta,
} from './ir/opset.js'
export { childVOps, walkVOp, someVOp } from './ir/walk.js'
export { parse, ParseError, type Parsed } from './ir/parse.js'
/** Schemas for the args of op definitions; see `defineVOp`. */
export * as arg from './ir/args.js'
export {
    type ArgSchema,
    type StandardSchemaV1,
    type StandardSchemaIssue,
    type StandardSchemaResult,
} from './ir/args.js'
export {
    count,
    countDistinct,
    sum,
    mean,
    min,
    max,
    col,
    lit,
    interval,
    decimal,
    cast,
    vOpToVExpr,
    type IVExpr,
    type VExpr,
    type LitReq,
    rowNumber,
    rank,
    denseRank,
    type CastTarget,
    type AggregateExpr,
    type Windowable,
    type WindowSpec,
    type RankingFunction,
    type SubqueryLike,
    type IsOneColumn,
} from './dataframe/value/index.js'
export {
    ALL_TYPECODES,
    dtype,
    DTCustom,
    DTDecimal,
    DECIMAL_MAX_PRECISION,
    type DataType,
    type DTNull,
    type DTString,
    type DTInt,
    type DTFloat,
    type DTBoolean,
    type DTDate,
    type DTTime,
    type DTTimestamp,
    type DTInterval,
    type IntervalFields,
    type IntervalValue,
    type DTUUID,
    type JSTypeFromDtype,
    type Typecode,
} from './ir/datatype.js'
export { type DataShape } from './ir/datashape.js'
