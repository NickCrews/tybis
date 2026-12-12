import { readings } from '../u3-ecosystem/fixtures.js'

export { readings }

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

export const expected = [...new Set(readings.rows.map(r => r.sensor))].map(sensor => {
    const xs = readings.rows.filter(r => r.sensor === sensor).map(r => r.x)
    return { sensor, v: mean(xs.map(x => x * x)) - mean(xs) ** 2 }
})
