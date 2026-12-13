import { describe, expect, it } from 'vitest'
import { From, Filter, UnboundRelation } from './ops/relation.js'
import { canonicalizeIds, replaceROps } from './replace.js'
import { litOp } from './ops/lit.js'
import { schema } from './schema.js'

const sch = schema({ a: 'int32' })

describe('replaceROps()', () => {
    it('replaces a placeholder op by its id in a query built from ops', () => {
        const placeholder = UnboundRelation.make({ id: 'p', schema: sch })
        const root = Filter.make({ source: placeholder, condition: litOp(true) })
        const table = From.make({ path: ['t'], schema: sch })
        const out = replaceROps(root, [[UnboundRelation.make({ id: 'p', schema: sch }), table]])
        expect(out.args['source']).toBe(table)
        expect(root.args['source']).toBe(placeholder)
    })
})

describe('canonicalizeIds()', () => {
    it('renumbers placeholder ids from $0', () => {
        const root = UnboundRelation.make({ id: 'random', schema: sch })
        expect(canonicalizeIds(root).args['id']).toBe('$0')
    })
})
