import { describe, it, expect } from 'vitest'
import * as ty from 'tybis'
import { sqliteDb } from './test-utils/sqlite.js'

const t = ty.table('t', { x: 'int64' })
const db = sqliteDb({ t: [{ x: 1 }, { x: 2 }, { x: 3 }, { x: 4 }] })

describe('level boundaries, run on SQLite', () => {
    it('take then filter filters the taken rows', () => {
        const q = t
            .sort({ x: 'asc' })
            .take(2)
            .filter(r => r.x.gt(1))
        expect(db.run(q)).toEqual([{ x: 2 }])
    })

    it('a derive can read a column derived just before it', () => {
        const q = t
            .derive(r => ({ a: r.x.add(1) }))
            .derive(r => ({ b: r.a.add(1) }))
            .sort({ x: 'asc' })
        expect(db.run(q)[0]).toEqual({ x: 1, a: 2, b: 3 })
    })

    it('a filter on a shadowed column reads the new value', () => {
        const q = t
            .derive(r => ({ x: r.x.mul(10) }))
            .filter(r => r.x.gt(25))
            .sort({ x: 'asc' })
        expect(db.run(q)).toEqual([{ x: 30 }, { x: 40 }])
    })
})

describe('whole-relation agg(), run on SQLite', () => {
    it('returns one row', () => {
        const q = t.agg(r => ({ n: ty.count(), total: r.x.sum() }))
        expect(db.run(q)).toEqual([{ n: 4, total: 10 }])
    })
})
