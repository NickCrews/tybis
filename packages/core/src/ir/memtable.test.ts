import { describe, expect, it } from 'vitest'
import { memTableFromJs } from './memtable.js'
import { schema } from './schema.js'

describe('memTableFromJs()', () => {
    it('builds a mem_table op with one literal per cell', () => {
        const op = memTableFromJs({ a: [1, null] }, schema({ a: 'int32' }))
        expect(op.kind).toBe('mem_table')
        expect(op.args.rows.map(r => r.map(c => c.kind))).toEqual([
            ['int_literal'],
            ['null_literal'],
        ])
    })
})
