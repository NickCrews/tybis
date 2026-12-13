import { describe, expect, it } from 'vitest'
import * as ty from '@tybis/core'
import { duckdbSql } from '@tybis/sql'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { customers, expectedVip } from '../../use-cases/u4-saved-search/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        '`parse(json, CORE_OPS)` rebuilds the stored filter through the op definitions, rejects unknown kinds, ' +
        'and recomputes every type; `supports` narrows the result for `compile`. ' +
        'A payload that claims the wrong dtype is rejected rather than corrected. ' +
        'There is no wire version, so a version-1 payload cannot be migrated.',
}

const table = ty.table(customers.name, tybisSchema(customers.schema))

function isCondition(op: ty.IVOp): op is ty.IVOp<ty.DTBoolean> {
    return op.dtype.typecode === 'boolean'
}

/** Load a saved filter, apply it to `customers`, and compile it for DuckDB. */
function load(text: string) {
    const condition = ty.parse(JSON.parse(text), ty.CORE_VOPS)
    if (!isCondition(condition)) throw new Error('a saved search must be a boolean condition')
    const query = ty.ops.Filter.make({ source: table._op, condition })
    if (!ty.supports(query, duckdbSql)) throw new Error('duckdb cannot run this saved search')
    return ty.compile(query, duckdbSql)
}

describe('u4: saved search', () => {
    const vip = ty.col('tier', 'string').eq('vip').and(ty.col('lifetime_value', 'float64').gt(1000))
    const text = JSON.stringify(vip.toOp())

    it('reloads a saved filter from JSON and runs it', async () => {
        expectSameRows(await run('duckdb', [customers], load(text)), expectedVip)
    })

    it('rejects an unknown op kind, naming it', () => {
        const bad = text.replace('"kind":"gt"', '"kind":"greater"')
        expect(() => load(bad)).toThrow("unknown op kind 'greater'")
    })

    it('rejects a payload that claims the wrong dtype', () => {
        const bad = text.replace(
            '"kind":"and","dtype":{"typecode":"boolean"',
            '"kind":"and","dtype":{"typecode":"string"',
        )
        expect(bad).not.toBe(text)
        expect(() => load(bad)).toThrow('$.dtype: stored {"typecode":"string"')
    })
})
