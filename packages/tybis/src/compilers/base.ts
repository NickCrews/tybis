import { type IROp } from '../relation/index.js'
import { type IVOp } from '../value/core.js'
import { type HasSupports, SUPPORTS } from '../req.js'

export { SUPPORTS }

export interface VCompiler<Result, Accepts extends IVOp = IVOp> {
    compileVOp(op: Accepts): Result
}

/**
 * Compiles relational ops to `Result`. To have {@link Relation.compile} reject trees it cannot
 * compile, declare the supported requirement tokens: `declare readonly [SUPPORTS]?: Tokens`.
 */
export interface RCompiler<
    Result,
    Accepts extends IROp = IROp,
    Supported extends string = string,
> extends HasSupports<Supported> {
    compileROp(op: Accepts): Result
}

export interface Compiler<
    VResult,
    RResult,
    VAccepts extends IVOp = IVOp,
    RAccepts extends IROp = IROp,
    Supported extends string = string,
>
    extends VCompiler<VResult, VAccepts>, RCompiler<RResult, RAccepts, Supported> {}
