import { describe, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../src/index.js'

describe('Type Safety', () => {
    it('should accept an explicit schema', () => {
        const penguins = ty.table('penguins', {
            species: 'string' as const,
            year: 'int32' as const,
            bill_length_mm: 'float64' as const,
        })

        expectTypeOf(penguins).toMatchTypeOf<ty.Table<{
            species: 'string'
            year: 'int32'
            bill_length_mm: 'float64'
        }>>()
    })

    it('should track schema through group and agg', () => {
        const penguins = ty.table('penguins', {
            species: 'string' as const,
            year: 'int32' as const,
            bill_length_mm: 'float64' as const,
        })

        const result = penguins.group(
            r => [r.col('species'), r.col('year')],
            g => g.agg({
                count: ty.count(),
                mean_bill: g.col('bill_length_mm').mean(),
            })
        )

        expectTypeOf(result).toMatchTypeOf<ty.Table<{
            species: 'string'
            year: 'int32'
            count: 'int64'
            mean_bill: 'float64'
        }>>()
    })

    it('should track schema through agg', () => {
        const penguins = ty.table('penguins', {
            species: 'string' as const,
            bill_length_mm: 'float64' as const,
        })

        const result = penguins.agg(r => ({
            count: ty.count(),
            max_bill: r.col('bill_length_mm').max(),
        }))

        expectTypeOf(result).toEqualTypeOf<ty.Table<{
            count: 'int64'
            max_bill: 'float64'
        }>>()
    })

    it('should track schema through group with no keys', () => {
        const penguins = ty.table('penguins', {
            species: 'string' as const,
            bill_length_mm: 'float64' as const,
        })

        const result = penguins.group(
            r => [],
            g => g.agg({ count: ty.count() })
        )

        expectTypeOf(result.schema).toMatchTypeOf<{ count: 'int64' }>()
        expectTypeOf<keyof typeof result.schema>().toEqualTypeOf<'count'>()
    })

    it('should track schema through derive', () => {
        const penguins = ty.table('penguins', {
            species: 'string' as const,
            bill_length_mm: 'float64' as const,
        })

        const result = penguins.derive(r => ({
            ratio: r.col('bill_length_mm').div(40),
        }))

        expectTypeOf(result).toMatchTypeOf<ty.Table<{
            species: 'string'
            bill_length_mm: 'float64'
            ratio: 'float64'
        }>>()
    })

    it('should replace the type of a column overwritten by derive', () => {
        const penguins = ty.table('penguins', {
            species: 'string' as const,
            year: 'int32' as const,
        })

        const result = penguins.derive(r => ({
            year: r.col('year').div(2),
        }))

        expectTypeOf(result.schema).toEqualTypeOf<{
            species: 'string'
            year: 'float64'
        }>()
        // The overwritten column stays usable in later operations.
        const next = result.derive(r => ({ y2: r.col('year').div(2) }))
        expectTypeOf(next.schema.y2).toEqualTypeOf<'float64'>()
    })
})
