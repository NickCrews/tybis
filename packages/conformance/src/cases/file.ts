import { csvFile, parquetFile } from '@tybis/core'
import type { Case } from '../case.js'

const schema = { species: 'string', year: 'int32', bill_length_mm: 'float64' } as const
const expected = [
    { species: 'Adelie', year: 2007, bill_length_mm: 39.1 },
    { species: 'Gentoo', year: 2008, bill_length_mm: null },
    { species: 'Chinstrap', year: 2009, bill_length_mm: 46.5 },
]

/**
 * Cases that read the files in this package's `files` folder, found at `dir`. The path is
 * stored in the query, so `dir` must be one the engine can read from: usually absolute.
 */
export function fileCases(dir: string): readonly Case[] {
    return [
        { id: 'file/csv', query: csvFile(`${dir}/penguins.csv`, schema), expected, ordered: false },
        {
            id: 'file/parquet',
            query: parquetFile(`${dir}/penguins.parquet`, schema),
            expected,
            ordered: false,
        },
    ]
}
