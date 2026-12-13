import { describe, expect, it } from 'vitest'
import { DTInt, type DTBoolean } from './datatype.js'
import { isROp, type IROp, type IVOp } from './ir.js'
import { litOp } from './ops/lit.js'
import { MemTable } from './ops/memtable.js'
import { From, Filter, Join, unboundRelation, type FilterOp, type JoinOp } from './ops/relation.js'
import { ColRef, Gt, ScalarSubquery } from './ops/value.js'
import { canonicalizeIds, replaceROps } from './replace.js'
import { schema, type Schema } from './schema.js'

const people = schema({ name: 'string', age: 'int32' })
const ids = schema({ id: 'int32' })
const UUID = '[0-9a-f-]{36}'

const filter = (source: IROp): FilterOp => Filter.make({ source, condition: litOp(true) })
const join = (left: IROp, right: IROp): JoinOp =>
    Join.make({ left, right, how: 'inner', on: litOp(true), outputs: {} })
const rows = (sch: Schema = people) => MemTable.make({ data: [], schema: sch })

/** A copy of `op` made through JSON, as if stored and read back: no node is shared with `op`. */
const viaJson = <T>(op: T): T => JSON.parse(JSON.stringify(op)) as T

describe('replaceROps()', () => {
    it('replaces the old op and keeps the ops above it, leaving the original unchanged', () => {
        const p = unboundRelation(people)
        const q = filter(p)
        const table = From.make({ path: ['hr', 'people'], schema: people })
        const out = replaceROps(q, [[p, table]]) as FilterOp
        expect(out.kind).toBe('filter')
        expect(out.args.source).toBe(table)
        expect(q.args.source).toBe(p)
    })

    it('replaces the root', () => {
        const p = unboundRelation(people)
        const table = From.make({ path: ['people'], schema: people })
        expect(replaceROps(p, [[p, table]])).toBe(table)
    })

    it('replaces two placeholders with the same schema on the two sides of a join', () => {
        const a = unboundRelation(ids)
        const b = unboundRelation(ids)
        const [aRows, bRows] = [rows(ids), rows(ids)]
        const both = replaceROps(join(a, b), [
            [a, aRows],
            [b, bRows],
        ]) as JoinOp
        expect([both.args.left, both.args.right]).toEqual([aRows, bRows])
        expect(both.args.left).toBe(aRows)
        // Replacing only one side leaves the other placeholder in place.
        const half = replaceROps(join(a, b), [[a, aRows]]) as JoinOp
        expect(half.args.left).toBe(aRows)
        expect(half.args.right).toBe(b)
    })

    it('replaces a node that both sides of a self-join read with one shared node', () => {
        const a = unboundRelation(ids)
        const f = filter(a)
        const out = replaceROps(join(f, f), [[a, rows(ids)]]) as JoinOp
        expect(out.args.left).toBe(out.args.right)
    })

    it('replaces a placeholder inside a scalar subquery', () => {
        const p = unboundRelation(people)
        const limits = unboundRelation(schema({ max_age: 'int32' }))
        const q = Filter.make({
            source: p,
            condition: Gt.make({
                left: ColRef.make({ name: 'age', dtype: DTInt(32) }),
                right: ScalarSubquery.make({ relation: limits }),
            }) as IVOp<DTBoolean>,
        })
        const out = replaceROps(q, [
            [p, rows()],
            [limits, rows(limits.schema)],
        ])
        expect(JSON.stringify(out)).not.toContain('"unbound_relation"')
    })

    it('finds a placeholder by its id in a copy read back from JSON', () => {
        const p = unboundRelation(people)
        const r = rows()
        const out = replaceROps(viaJson(filter(p)), [[p, r]]) as FilterOp
        expect(out.args.source).toBe(r)
    })

    it('replaces both copies of a placeholder that a self-join shared before JSON', () => {
        const p = unboundRelation(people)
        const r = rows()
        const out = replaceROps(viaJson(join(p, p)), [[p, r]]) as JoinOp
        expect(out.args.left).toBe(r)
        expect(out.args.right).toBe(r)
    })

    it('finds a table by its path, not by identity', () => {
        const q = viaJson(filter(From.make({ path: ['hr', 'people'], schema: people })))
        const r = rows()
        const sameTable = From.make({ path: ['hr', 'people'], schema: people })
        expect((replaceROps(q, [[sameTable, r]]) as FilterOp).args.source).toBe(r)
    })

    it('does not match a table with another path', () => {
        const q = From.make({ path: ['hr', 'people'], schema: people })
        expect(() =>
            replaceROps(q, [[From.make({ path: ['people'], schema: people }), rows()]]),
        ).toThrowErrorMatchingInlineSnapshot(
            `[Error: replace() got 1 relation(s) that are not in this relation: table people]`,
        )
    })

    it('rejects a table whose path matches but whose schema differs', () => {
        const q = From.make({ path: ['people'], schema: schema({ name: 'string' }) })
        expect(() =>
            replaceROps(q, [[From.make({ path: ['people'], schema: people }), rows()]]),
        ).toThrowErrorMatchingInlineSnapshot(
            `[Error: replace() old table people has schema {name: string, age: int32}, but in this relation it has {name: string}]`,
        )
    })

    it('matches any other op by identity, not by equality', () => {
        const f = filter(From.make({ path: ['people'], schema: people }))
        const r = rows()
        expect(replaceROps(f, [[f, r]])).toBe(r)
        const equalCopy = filter(From.make({ path: ['people'], schema: people }))
        expect(() => replaceROps(f, [[equalCopy, r]])).toThrow(
            'not in this relation: relation with columns {name, age}',
        )
    })

    it('rejects a new op whose schema differs from the old one', () => {
        const p = unboundRelation(people)
        const wrong = From.make({
            path: ['people'],
            schema: schema({ name: 'string', age: 'int64' }),
        })
        expect(() => replaceROps(p, [[p, wrong]])).toThrowErrorMatchingInlineSnapshot(
            `[Error: replace() new schema {name: string, age: int64} does not match old schema {name: string, age: int32}]`,
        )
    })

    it('rejects an old op that is not in the query', () => {
        const p = unboundRelation(people)
        const other = unboundRelation(schema({ species: 'string' }))
        expect(() =>
            replaceROps(filter(p), [
                [p, rows()],
                [other, rows(other.schema)],
            ]),
        ).toThrow(
            new RegExp(
                `^replace\\(\\) got 1 relation\\(s\\) that are not in this relation: relation\\(\\) placeholder \\{species\\} with id ${UUID}$`,
            ),
        )
    })

    it('rejects the same old op twice', () => {
        const p = unboundRelation(people)
        expect(() =>
            replaceROps(p, [
                [p, rows()],
                [p, rows()],
            ]),
        ).toThrow(
            new RegExp(
                `^replace\\(\\) got relation\\(\\) placeholder \\{name, age\\} with id ${UUID} to replace twice$`,
            ),
        )
    })
})

describe('canonicalizeIds()', () => {
    const build = () => {
        const a = unboundRelation(ids)
        const b = unboundRelation(ids)
        return join(join(a, b), a)
    }

    it('gives two queries built the same way the same JSON', () => {
        expect(JSON.stringify(build())).not.toBe(JSON.stringify(build()))
        expect(JSON.stringify(canonicalizeIds(build()))).toBe(
            JSON.stringify(canonicalizeIds(build())),
        )
    })

    it('numbers placeholders in the order a walk first reaches them, one id per placeholder', () => {
        const found: string[] = []
        const walk = (node: unknown): void => {
            if (isROp(node) && node.kind === 'unbound_relation')
                found.push(node.args['id'] as string)
            if (node && typeof node === 'object') Object.values(node).forEach(walk)
        }
        walk(canonicalizeIds(build()))
        expect(found).toEqual(['$0', '$1', '$0'])
    })

    it('keeps a query without placeholders as the same node', () => {
        const q = filter(From.make({ path: ['t'], schema: ids }))
        expect(canonicalizeIds(q)).toBe(q)
    })

    it('keeps the placeholders replaceable by their new ids', () => {
        const canonical = canonicalizeIds(filter(unboundRelation(people))) as FilterOp
        const r = rows()
        const out = replaceROps(canonical, [[canonical.args.source, r]]) as FilterOp
        expect(out.args.source).toBe(r)
    })
})
