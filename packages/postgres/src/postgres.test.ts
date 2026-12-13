import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { coreCases } from '@tybis/conformance'
import { describeEngine } from '@tybis/conformance/vitest'
import pg from 'pg'
import postgres from 'postgres'
import { afterAll } from 'vitest'
import { pgAdapter, pgliteAdapter, postgresEngine, postgresJsAdapter } from './index.js'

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
