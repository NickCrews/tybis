// The dataframe API: typed builders over the IR.
export { Relation, table } from './dataframe/relation/index.js'
export type {
    JoinKey,
    JoinSchema,
    KeysOf,
    Nullable,
    PairJoinHow,
    SuffixClash,
} from './dataframe/relation/join.js'
// The IR, data types and compilers (src/ir). Nothing in it depends on the dataframe API.
export { type TablePath, type BuiltinROp, type JoinHow } from './ir/ops/relation.js'
export { schema, type Schema, type InferSchema } from './ir/schema.js'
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
    opMeta,
} from './ir/ir.js'
export { type BuiltinVOp } from './ir/ops/value.js'
export { type IntervalParts } from './ir/ops/lit.js'
export { childVOps, walkVOp, someVOp } from './ir/walk.js'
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
