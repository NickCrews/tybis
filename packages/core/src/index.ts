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
// The `dtype`, `dshape` and `schema` specs of op definitions, with their static types, and the
// type-level pieces for writing new ones.
export {
    typed,
    withCheck,
    shapeOf,
    shapeOfEach,
    dtypeOf,
    argOf,
    schemaArgOf,
    highestDtypeOf,
    quotientDtypeOf,
    widerIntervalOf,
    intervalOf,
    schemaOf,
    exprSchemaOf,
    extendSchemaOf,
} from './ir/typefn.js'
export { asNullable, highestDataType, quotientDataType } from './ir/datatype.js'
export { highestDataShape } from './ir/datashape.js'
export type {
    TypeFn,
    Apply,
    StaticRule,
    TypeRule,
    Const,
    At,
    Same,
    Typed,
    StaticOf,
    RuleOut,
    DtypesAt,
    ShapesAt,
    ShapesInArrayAt,
    ArgAt,
    SchemaAt,
    RecordsAt,
    SchemaAndRecordAt,
    HighestShape,
    HighestDtype,
    HighestDtypeOf,
    QuotientDtypeOf,
    WiderIntervalOf,
    IntervalOf,
    AsSchema,
    DtypeOfValue,
    ExprSchema,
    ExprSchemaOf,
    ExtendSchemaOf,
} from './ir/typefn.js'
export type { NullableColumnOf } from './ir/ops/value.js'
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
    makerOf,
    rmakerOf,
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
    type TypedVOpDef,
    type TypedROpDef,
    type VType,
    type VTypeFn,
    type SchemaFn,
    type VOpNode,
    type ROpNode,
    type Json,
    type OpMeta,
    type FromArgs,
} from './ir/ir.js'
// Helpers for the `type` and `schema` functions of op definitions.
export * as argtypes from './ir/argtypes.js'
export { type BuiltinVOp } from './ir/ops/value.js'
export { type IntervalParts } from './ir/ops/lit.js'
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
    sum,
    mean,
    min,
    max,
    col,
    lit,
    interval,
    vOpToVExpr,
    type IVExpr,
    type VExpr,
    type LitReq,
    rowNumber,
    rank,
    denseRank,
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
