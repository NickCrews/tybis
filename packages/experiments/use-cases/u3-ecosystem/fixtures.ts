import type { TableFixture } from '../../harness/index.js'

export const readings = {
    name: 'readings',
    schema: { sensor: 'string', x: 'float', y: 'float' },
    rows: [
        { sensor: 'a', x: 1, y: 2 },
        { sensor: 'a', x: 2, y: 4 },
        { sensor: 'a', x: 3, y: 6 },
        { sensor: 'b', x: 1, y: 5 },
        { sensor: 'b', x: 2, y: 3 },
        { sensor: 'b', x: 3, y: 1.5 },
    ],
} as const satisfies TableFixture

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

export const expected = [...new Set(readings.rows.map(r => r.sensor))].map(sensor => {
    const rs = readings.rows.filter(r => r.sensor === sensor)
    const xs = rs.map(r => r.x),
        ys = rs.map(r => r.y)
    return { sensor, c: mean(rs.map(r => r.x * r.y)) - mean(xs) * mean(ys) }
})
