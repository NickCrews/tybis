// Writes dist/cases.json: every core case and the file cases as IR, for implementations not
// written in TypeScript. The cases themselves are in src/cases. File paths are relative to
// this package's root, where the `files` folder is.
import { mkdirSync, writeFileSync } from 'node:fs'
import { coreCases, fileCases, serializeCases } from '../src/index.js'

const dist = new URL('../dist/', import.meta.url)
mkdirSync(dist, { recursive: true })
writeFileSync(new URL('cases.json', dist), serializeCases([...coreCases, ...fileCases('files')]))
