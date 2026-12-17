import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import * as wasm from '@duckdb/duckdb-wasm/blocking'
import { DuckDBInstance } from '@duckdb/node-api'
import { coreCases, fileCases } from '@tybis/conformance'
import { describeEngine } from '@tybis/conformance/vitest'
import { duckdbEngine, nodeApiAdapter, wasmAdapter } from './index.js'

const files = fileURLToPath(new URL('../../conformance/files', import.meta.url))
const conn = await (await DuckDBInstance.create(':memory:')).connect()

describeEngine(duckdbEngine(nodeApiAdapter(conn)), {
    cases: [...coreCases, ...fileCases(files)],
    tableMode: true,
})

// duckdb-wasm's blocking build runs in Node. Its connection's methods are synchronous; the
// browser's AsyncDuckDBConnection has the same methods returning promises.
const resolve = createRequire(import.meta.url).resolve
const bundle = (name: string) => ({
    mainModule: resolve(`@duckdb/duckdb-wasm/dist/duckdb-${name}.wasm`),
    mainWorker: resolve(`@duckdb/duckdb-wasm/dist/duckdb-node-${name}.worker.cjs`),
})
const db = await wasm.createDuckDB(
    { mvp: bundle('mvp'), eh: bundle('eh') },
    new wasm.VoidLogger(),
    wasm.NODE_RUNTIME,
)
await db.instantiate()

// The wasm build cannot read files from the Node file system, so it gets no file cases.
describeEngine(duckdbEngine(wasmAdapter(db.connect())), { cases: coreCases, tableMode: true })
