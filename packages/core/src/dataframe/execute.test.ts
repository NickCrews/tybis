import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../index.js'

/**
 * An engine that supports tokens `S`: it supports a query when every kind in it is in
 * `kinds`, and answers every query with `rows`.
 */
function fakeEngine<const S extends string>(kinds: readonly S[], rows: Record<string, unknown>[]) {
    const engine: ty.Engine<S | ty.AnyDtReq> = {
        name: 'fake',
        supports(query) {
            const stack = [ty.rootNode(query)]
            while (stack.length > 0) {
                const n = stack.pop()!
                if (!(kinds as readonly string[]).includes(n.kind)) return false
                stack.push(...ty.childNodes(n))
            }
            return true
        },
        run: async () => rows,
    }
    return engine
}

const people = ty.table('people', { name: 'string', age: 'int32' })

describe('execute', () => {
    it("returns the engine's rows, typed by the query's schema", async () => {
        const engine = fakeEngine(['from'], [{ name: 'Ann', age: 30 }])
        const rows = await ty.execute(people, engine)
        expect(rows).toEqual([{ name: 'Ann', age: 30 }])
        expectTypeOf(rows).toEqualTypeOf<{ name: string | null; age: number | null }[]>()
    })

    it('is a type error for a query the engine does not support', async () => {
        const engine = fakeEngine(['from'], [])
        const filtered = people.filter(r => r.age.gt(1))
        // @ts-expect-error the engine has no filter
        const run = ty.execute(filtered, engine)
        await expect(run).rejects.toThrow('fake cannot run this query')
    })

    it('checks at runtime a query whose tokens are unknown', async () => {
        const engine = fakeEngine(['from'], [])
        const unknown = new ty.Relation(people.filter(r => r.age.gt(1))._op)
        await expect(ty.execute(unknown, engine)).rejects.toThrow('fake cannot run this query')
    })
})
