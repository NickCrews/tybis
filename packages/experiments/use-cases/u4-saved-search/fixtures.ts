import type { TableFixture } from '../../harness/index.js'

export const customers = {
    name: 'customers',
    schema: { id: 'int', name: 'string', tier: 'string', lifetime_value: 'float' },
    rows: [
        { id: 1, name: 'ann', tier: 'vip', lifetime_value: 1500 },
        { id: 2, name: 'ben', tier: 'vip', lifetime_value: 900 },
        { id: 3, name: 'cat', tier: 'regular', lifetime_value: 5000 },
        { id: 4, name: 'dan', tier: 'vip', lifetime_value: 2500 },
    ],
} as const satisfies TableFixture

export const expectedVip = customers.rows.filter(c => c.tier === 'vip' && c.lifetime_value > 1000)
export const expectedLegacy = customers.rows.filter(c => c.lifetime_value > 2000)
