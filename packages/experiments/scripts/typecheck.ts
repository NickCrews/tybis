// Type-checks the shared code and every implementation and archive entry with its
// own tsconfig, so declaration merging in one implementation cannot leak into another.

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const projects = [
    join(root, 'tsconfig.json'),
    ...['implementations', 'archive'].flatMap(group => {
        const dir = join(root, group)
        return existsSync(dir)
            ? readdirSync(dir)
                  .map(d => join(dir, d, 'tsconfig.json'))
                  .filter(existsSync)
            : []
    }),
]

let failed = 0
for (const project of projects) {
    try {
        execFileSync(join(root, 'node_modules', '.bin', 'tsc'), ['-p', project, '--noEmit'], {
            cwd: root,
            stdio: 'inherit',
        })
        console.log(`ok   ${relative(root, project)}`)
    } catch {
        console.log(`FAIL ${relative(root, project)}`)
        failed++
    }
}
process.exit(failed ? 1 : 0)
