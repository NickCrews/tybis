export {
    defineCase,
    resolveStatus,
    type Case,
    type CaseResult,
    type CaseStatus,
    type XFail,
} from './case.js'
export { compareRows, checkJsType, FLOAT_RELATIVE_TOLERANCE } from './compare.js'
export {
    runCompilerCase,
    runEngineCase,
    type EngineCaseOptions,
    type TableLoader,
} from './harness.js'
export * as fixtures from './fixtures.js'
export { valueCases } from './cases/value.js'
export { relationCases } from './cases/relation.js'
export { fileCases } from './cases/file.js'
export { serializeCases } from './serialize.js'

import { valueCases } from './cases/value.js'
import { relationCases } from './cases/relation.js'
import type { Case } from './case.js'

/** Every core case that needs no files: {@link valueCases} then {@link relationCases}. */
export const coreCases: readonly Case[] = [...valueCases, ...relationCases]
