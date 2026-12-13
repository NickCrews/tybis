import { fileURLToPath } from 'node:url'
import { DuckDBInstance } from '@duckdb/node-api'
import { coreCases, fileCases } from '@tybis/conformance'
import { describeEngine } from '@tybis/conformance/vitest'
import { duckdbEngine, nodeApiDriver } from './index.js'

const files = fileURLToPath(new URL('../../conformance/files', import.meta.url))
const conn = await (await DuckDBInstance.create(':memory:')).connect()

describeEngine(duckdbEngine(nodeApiDriver(conn)), {
    cases: [...coreCases, ...fileCases(files)],
    tableMode: true,
})
