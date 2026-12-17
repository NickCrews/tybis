import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { coreCases } from '@tybis/conformance'
import { describeEngine } from '@tybis/conformance/vitest'
import { neon, neonConfig } from '@neondatabase/serverless'
import pg from 'pg'
import postgres from 'postgres'
import { afterAll } from 'vitest'
import {
    neonHttpAdapter,
    pgAdapter,
    pgliteAdapter,
    postgresEngine,
    postgresJsAdapter,
} from './index.js'

describeEngine(postgresEngine(pgliteAdapter(new PGlite())), { cases: coreCases, tableMode: true })

/**
 * Connection options for a new PGlite database served over a socket, for the clients that
 * talk to a server. The socket server takes one connection at a time, so each client gets its own.
 */
async function serve() {
    const server = new PGLiteSocketServer({ db: await PGlite.create(), host: '127.0.0.1', port: 0 })
    await server.start()
    afterAll(() => server.stop())
    return {
        host: '127.0.0.1',
        port: Number(server.getServerConn().split(':').at(-1)),
        user: 'postgres',
        database: 'postgres',
    }
}

const client = new pg.Client(await serve())
await client.connect()
afterAll(() => client.end())
describeEngine(postgresEngine(pgAdapter(client)), { cases: coreCases, tableMode: true })

const sql = postgres({ ...(await serve()), max: 1 })
afterAll(() => sql.end())
describeEngine(postgresEngine(postgresJsAdapter(sql)), { cases: coreCases, tableMode: true })

/**
 * Neon's HTTP endpoint, served by a PGlite database: the request is `{ query, params }`, and the
 * response lists each column's name and type OID, with every value as text, as Neon sends it.
 * The driver's `fetchFunction` is global, so requests for any other host go to the real `fetch`.
 */
const FAKE_NEON_HOST = 'fake.neon.test'
const neonDb = await PGlite.create()
const rawText = new Proxy({}, { get: () => (value: string) => value })
neonConfig.fetchFunction = async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>
    if (!headers['Neon-Connection-String']!.includes(FAKE_NEON_HOST)) return fetch(url, init)
    const { query, params } = JSON.parse(init.body as string)
    try {
        const result = await neonDb.query<unknown[]>(query, params, {
            rowMode: 'array',
            parsers: rawText,
        })
        const { fields, rows } = result
        return Response.json({ fields, rows, command: '', rowCount: rows.length })
    } catch (e) {
        return Response.json({ message: (e as Error).message }, { status: 400 })
    }
}
describeEngine(postgresEngine(neonHttpAdapter(neon(`postgresql://u:p@${FAKE_NEON_HOST}/db`))), {
    cases: coreCases,
    tableMode: true,
})

// Set NEON_DATABASE_URL to also run the suite against a real Neon database.
const neonUrl = process.env['NEON_DATABASE_URL']
if (neonUrl) {
    describeEngine(postgresEngine(neonHttpAdapter(neon(neonUrl))), {
        cases: coreCases,
        tableMode: true,
    })
}
