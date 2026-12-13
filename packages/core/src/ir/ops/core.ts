import { opSet, type NodesOf } from '../opset.js'
import { CORE_ROPS, CORE_SOURCE_ROPS } from './relation.js'
import { CORE_VOPS } from './value.js'

export { CORE_ROPS, CORE_SOURCE_ROPS, CORE_VOPS }

/** Every op defined by the core: {@link CORE_VOPS} and {@link CORE_ROPS}. */
export const CORE_OPS = opSet(CORE_VOPS, CORE_ROPS)

/** A node of a core op. */
export type BuiltinOp = NodesOf<typeof CORE_OPS>
