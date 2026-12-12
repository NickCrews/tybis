import type { CellResult, ImplementationResult, Results } from '../../scripts/build-results.js'
import { RUNTIME_SCENARIOS, type RuntimeResult } from '../../harness/runtime.js'
import { SKETCH_LEGEND } from '../../harness/sketch.js'
import { SCENARIOS } from '../../harness/stress.js'
import type { StressResult } from '../../scripts/measure.js'
const response = await fetch('./generated/results.json')
if (!response.ok) {
    document.getElementById('app')!.innerHTML =
        '<h1>No results yet</h1><p>Run <code>pnpm results</code> in <code>packages/experiments</code>.</p>'
    throw new Error('results.json not found')
}
const results = (await response.json()) as Results
const app = document.getElementById('app')!
const nav = document.getElementById('nav')!

const useCases = results.cases.filter(c => c.kind === 'use-case')
const measurementCases = results.cases.filter(c => c.kind === 'measurement')
const impls = results.implementations

// --- helpers -------------------------------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
/** Escape, then render `code` spans. */
const inline = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>')
const signed = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(2)}`
const shortId = (id: string) => id.split('-')[0]!

const STATUS_LABEL: Record<CellResult['status'], string> = {
    full: 'full',
    partial: 'partial',
    unsupported: 'unsupported',
    missing: 'missing',
}
function badge(status: CellResult['status']): string {
    return `<span class="badge badge-${status}">${STATUS_LABEL[status]}</span>`
}
function testSummary(cell: CellResult): string {
    if (!cell.tests.length) return '<span class="muted">no tests</span>'
    const passed = cell.tests.filter(t => t.state === 'passed').length
    const failed = cell.tests.filter(t => t.state === 'failed').length
    return `<span class="${failed ? 'fail' : 'pass'}">${passed}/${cell.tests.length} tests pass</span>`
}
function tagLinks(tags: readonly string[]): string {
    return tags
        .map(
            t =>
                `<a class="tag" href="#req-${t}" title="${esc(results.requirements.find(r => r.id === t)?.slug ?? '')}">${t}</a>`,
        )
        .join(' ')
}
function testList(cell: CellResult): string {
    if (!cell.tests.length) return ''
    return `<ul class="tests">${cell.tests
        .map(
            t => `<li class="test-${t.state}">
        <span class="mark" aria-hidden="true">${t.state === 'passed' ? '✓' : t.state === 'failed' ? '✗' : '–'}</span>
        <span class="sr-only">${t.state}</span> ${esc(t.name)}
        ${t.message ? `<pre class="failure">${esc(t.message)}</pre>` : ''}</li>`,
        )
        .join('')}</ul>`
}
function cellBlock(impl: ImplementationResult, caseId: string, heading: string): string {
    const cell = impl.cells[caseId]
    if (!cell) return ''
    return `<section class="cell" id="cell-${impl.id}-${caseId}">
        <header class="cell-head">
            <h3>${heading}</h3>
            ${badge(cell.status)} ${testSummary(cell)}
        </header>
        ${cell.notes ? `<p class="notes">${inline(cell.notes)}</p>` : ''}
        ${testList(cell)}
        ${cell.codeHtml ? `<div class="code">${cell.codeHtml}</div>` : '<p class="muted">No test file.</p>'}
    </section>`
}

// --- measurements summaries ---------------------------------------------------------

const stressOf = (implId: string) => results.measurements[implId]?.stress ?? []
const baseline = (stress: readonly StressResult[]) =>
    stress.find(s => s.scenario === 'chain-1')?.checkSeconds ?? 0

function m1Summary(implId: string): string {
    const stress = stressOf(implId)
    if (!stress.length) return '<span class="muted">—</span>'
    const base = baseline(stress)
    const worst = Math.max(...stress.map(s => (s.checkSeconds ?? Infinity) - base))
    const unsound = stress.filter(s => s.outcome === 'unsound').length
    const gates = results.measurements[implId]?.gates
    return `<span>${Number.isFinite(worst) ? signed(worst) : '+∞'}s worst</span><br>${
        !gates
            ? '<span class="badge badge-unsupported">no gating</span>'
            : unsound
              ? `<span class="badge badge-partial">${unsound} unsound</span>`
              : '<span class="badge badge-full">sound</span>'
    }`
}
function m2Summary(implId: string): string {
    const b = results.measurements[implId]?.bundle
    return b ? `${(b.gzip / 1024).toFixed(1)} KB gz` : '<span class="muted">—</span>'
}
function m3Summary(implId: string): string {
    const n = results.measurements[implId]?.newOp
    return n ? `${n.lines} lines` : '<span class="muted">—</span>'
}
const runtimeOf = (implId: string): readonly RuntimeResult[] =>
    results.measurements[implId]?.runtime ?? []
const compileMs = (implId: string, scenario: string) =>
    runtimeOf(implId).find(r => r.scenario === scenario)?.compileMs ?? null
const ms = (x: number | null) =>
    x === null
        ? '—'
        : x < 0.01
          ? `${(x * 1000).toFixed(1)} µs`
          : x < 10
            ? `${x.toFixed(2)} ms`
            : `${x.toFixed(0)} ms`
/** `chain-2000` ÷ `chain-200`: about 10 for linear compile time, about 100 for quadratic. */
function depthRatio(implId: string): number | null {
    const a = compileMs(implId, 'chain-200'),
        b = compileMs(implId, 'chain-2000')
    return a && b ? b / a : null
}
function m4Summary(implId: string): string {
    const ratio = depthRatio(implId)
    if (ratio === null) return '<span class="muted">—</span>'
    return `<span>${ms(compileMs(implId, 'chain-2000'))} for 2000</span><br>${
        ratio < 25
            ? '<span class="badge badge-full">linear</span>'
            : `<span class="badge badge-partial">×${ratio.toFixed(0)} per 10× nodes</span>`
    }`
}
const M_SUMMARY: Record<string, (implId: string) => string> = {
    'm1-typecheck-cost': m1Summary,
    'm2-bundle-size': m2Summary,
    'm3-new-op': m3Summary,
    'm4-compile-time': m4Summary,
}

// --- views ------------------------------------------------------------------------------

function matrixView(): string {
    const head = [...useCases, ...measurementCases]
        .map(
            c =>
                `<th scope="col"><a href="#case-${c.id}">${shortId(c.id)}</a><div class="th-title">${esc(c.title)}</div><div class="th-tags">${tagLinks(c.tags)}</div></th>`,
        )
        .join('')
    const rows = impls
        .map(impl => {
            const cells = useCases
                .map(c => {
                    const cell = impl.cells[c.id]
                    if (!cell) return '<td></td>'
                    return `<td class="matrix-cell"><a href="#case-${c.id}--${impl.id}">${badge(cell.status)}<br>${testSummary(cell)}</a></td>`
                })
                .join('')
            const mcells = measurementCases
                .map(
                    c =>
                        `<td class="matrix-cell"><a href="#case-${c.id}">${M_SUMMARY[c.id]?.(impl.id) ?? ''}</a></td>`,
                )
                .join('')
            return `<tr><th scope="row"><a href="#impl-${impl.id}">${esc(impl.title)}</a>${impl.typeErrors.length ? `<div class="fail">${impl.typeErrors.length} type errors</div>` : ''}</th>${cells}${mcells}</tr>`
        })
        .join('')
    return `<h1>Implementations × use cases</h1>
    <p class="lede">Each implementation has one test file per use case, run against real DuckDB and SQLite.
    A cell's status is the implementation's own claim (its <code>meta</code> export); the tests are what back it up.
    Code views show the error each <code>@ts-expect-error</code> suppresses and the type at each <code>// ^?</code>.</p>
    <div class="table-wrap"><table class="matrix"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
    <p class="muted small">Generated ${new Date(results.generatedAt).toLocaleString()}.</p>`
}

// The implementations shown side by side on a case page. `case-<id>--<impl>_<impl>` picks
// them, `case-<id>--all` shows every one, and a bare `case-<id>` reuses the last pick.
const SHOWN_KEY = 'tybis-experiments:shown'
function loadShown(): string[] {
    try {
        const ids = (localStorage.getItem(SHOWN_KEY) ?? '')
            .split('_')
            .filter(id => impls.some(i => i.id === id))
        return ids.length ? ids : impls.map(i => i.id)
    } catch {
        return impls.map(i => i.id)
    }
}
let shownIds = loadShown()
function setShown(ids: string[]): void {
    shownIds = ids
    try {
        localStorage.setItem(SHOWN_KEY, ids.join('_'))
    } catch {
        /* storage unavailable */
    }
}
const shownHash = (caseId: string, ids: string[]) =>
    `#case-${caseId}--${ids.length === impls.length ? 'all' : ids.join('_')}`

function caseView(caseId: string, pick?: string): string {
    const c = results.cases.find(x => x.id === caseId)
    if (!c) return notFound()
    if (c.kind === 'measurement') return measurementView(caseId)
    if (pick === 'all') setShown(impls.map(i => i.id))
    else if (pick) {
        const ids = pick.split('_').filter(id => impls.some(i => i.id === id))
        if (ids.length) setShown(ids)
    }
    const shown = impls.filter(i => shownIds.includes(i.id))
    const toggle = (id: string) => {
        const on = shownIds.includes(id)
        const next = on
            ? shownIds.filter(x => x !== id)
            : impls.map(i => i.id).filter(x => x === id || shownIds.includes(x))
        return next.length ? shownHash(caseId, next) : shownHash(caseId, shownIds)
    }
    const picker = `<div class="picker">Show:
        ${impls
            .map(i => {
                const on = shownIds.includes(i.id)
                return `<span class="toggle"><a href="${toggle(i.id)}" class="${on ? 'on' : ''}" role="checkbox" aria-checked="${on}">${on ? '☑' : '☐'} ${esc(i.title)}</a><a href="${shownHash(caseId, [i.id])}" class="only" title="Show only this one">only</a></span>`
            })
            .join('')}
        <a href="${shownHash(
            caseId,
            impls.map(i => i.id),
        )}" class="${shown.length === impls.length ? 'active' : ''}">all</a></div>`
    return `<h1>${shortId(c.id)}: ${esc(c.title)}</h1>
    <div class="tags">${tagLinks(c.tags)}</div>
    <details class="spec" open><summary>Spec</summary>${c.specHtml}</details>
    ${picker}
    <div class="${shown.length > 1 ? 'columns' : ''}">
        ${shown.map(impl => cellBlock(impl, caseId, `<a href="#impl-${impl.id}">${esc(impl.title)}</a>`)).join('')}
    </div>`
}

function implView(implId: string): string {
    const impl = impls.find(i => i.id === implId)
    if (!impl) return notFound()
    const toc = useCases
        .map(c => `<a href="#impl-${impl.id}--${c.id}">${shortId(c.id)}</a>`)
        .join(' · ')
    return `<h1>${esc(impl.title)}</h1>
    <div class="readme">${impl.readmeHtml}</div>
    ${impl.typeErrors.length ? `<pre class="failure">${esc(impl.typeErrors.join('\n'))}</pre>` : ''}
    <p class="toc">Use cases: ${toc} · <a href="#impl-${impl.id}--lib">library</a></p>
    ${useCases.map(c => cellBlock(impl, c.id, `<a href="#case-${c.id}">${shortId(c.id)}: ${esc(c.title)}</a>`)).join('')}
    <h2 id="lib">Library</h2>
    ${impl.lib.map(f => `<details class="lib-file"><summary><code>${esc(f.path)}</code></summary><div class="code">${f.html}</div></details>`).join('')}`
}

function reqView(reqId: string): string {
    const req = results.requirements.find(r => r.id === reqId)
    if (!req) return notFound()
    const tagged = results.cases.filter(c => c.tags.includes(reqId))
    const rows = impls
        .map(
            impl =>
                `<tr><th scope="row"><a href="#impl-${impl.id}">${esc(impl.title)}</a></th>${tagged
                    .map(c => {
                        if (c.kind === 'measurement')
                            return `<td><a href="#case-${c.id}">${M_SUMMARY[c.id]?.(impl.id) ?? ''}</a></td>`
                        const cell = impl.cells[c.id]
                        return `<td>${cell ? `<a href="#case-${c.id}--${impl.id}">${badge(cell.status)}</a>${cell.notes ? `<div class="small">${inline(cell.notes)}</div>` : ''}` : ''}</td>`
                    })
                    .join('')}</tr>`,
        )
        .join('')
    return `<h1>${req.id}. ${esc(req.slug)}</h1>
    <p class="muted">${esc(req.group)}</p>
    <div class="req">${req.html}</div>
    <h2>Exercised by</h2>
    ${
        tagged.length
            ? `<div class="table-wrap"><table class="matrix"><thead><tr><th></th>${tagged.map(c => `<th scope="col"><a href="#case-${c.id}">${shortId(c.id)}</a><div class="th-title">${esc(c.title)}</div></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`
            : '<p class="muted">No use case is tagged with this requirement yet.</p>'
    }`
}

function reqIndexView(): string {
    let group = ''
    const items = results.requirements
        .map(r => {
            const cases = results.cases.filter(c => c.tags.includes(r.id)).map(c => shortId(c.id))
            const head =
                r.group !== group
                    ? `</ul><h2>${esc((group = r.group))}</h2><ul class="req-list">`
                    : ''
            return `${head}<li><a href="#req-${r.id}">${r.id}. ${esc(r.slug)}</a> <span class="muted">${cases.join(', ') || 'not covered'}</span></li>`
        })
        .join('')
    return `<h1>Requirements</h1><p class="lede">From <code>docs/op-compilation/prd.md</code>, with the use cases that exercise each.</p><ul class="req-list">${items}</ul>`
}

const sketchHtml = (sketch: string | undefined) =>
    sketch ? `<pre class="sketch">${esc(sketch)}</pre>` : ''
const legend = (extra = '') => `<p class="small muted">Trees: ${inline(SKETCH_LEGEND)}${extra}</p>`

function measurementView(caseId: string): string {
    const c = results.cases.find(x => x.id === caseId)!
    let body = ''
    if (caseId === 'm1-typecheck-cost') {
        const scenarios = stressOf(impls[0]!.id).map(s => s.scenario)
        const sketches = new Map(SCENARIOS.map(s => [s.name, s.sketch]))
        body = `${legend(caseId === 'm1-typecheck-cost' ? ' The SQLite call is a type error in implementations that gate dialects; in the others it compiles.' : '')}<div class="table-wrap"><table class="matrix numeric"><thead><tr><th scope="col">scenario</th>${impls.map(i => `<th scope="col">${esc(i.title)}</th>`).join('')}</tr></thead><tbody>
        ${scenarios
            .map(
                name =>
                    `<tr><th scope="row"><code>${name}</code>${sketchHtml(sketches.get(name))}</th>${impls
                        .map(impl => {
                            const stress = stressOf(impl.id)
                            const s = stress.find(x => x.scenario === name)
                            if (!s) return '<td></td>'
                            const delta =
                                s.checkSeconds === null ? '—' : `${s.checkSeconds.toFixed(2)}s`
                            const over =
                                s.checkSeconds === null || name === 'chain-1'
                                    ? ''
                                    : ` <span class="muted">(${signed(s.checkSeconds - baseline(stress))})</span>`
                            const outcome =
                                s.outcome === 'ok'
                                    ? ''
                                    : `<br><span class="badge badge-${s.outcome === 'unsound' ? 'partial' : 'unsupported'}">${s.outcome}</span>`
                            return `<td title="${esc(s.detail ?? '')}">${delta}${over}<div class="small muted">${s.instantiations?.toLocaleString() ?? '—'} inst.</div>${outcome}</td>`
                        })
                        .join('')}</tr>`,
            )
            .join('')}
        <tr><th scope="row">gates dialects statically</th>${impls.map(i => `<td>${results.measurements[i.id]?.gates ? 'yes' : '<span class="badge badge-unsupported">no</span>'}</td>`).join('')}</tr>
        </tbody></table></div>`
    } else if (caseId === 'm2-bundle-size') {
        body = `<div class="table-wrap"><table class="matrix numeric"><thead><tr><th></th><th scope="col">minified</th><th scope="col">gzip</th></tr></thead><tbody>
        ${impls
            .map(i => {
                const b = results.measurements[i.id]?.bundle
                return `<tr><th scope="row">${esc(i.title)}</th><td>${b ? `${(b.minified / 1024).toFixed(1)} KB` : '—'}</td><td>${b ? `${(b.gzip / 1024).toFixed(1)} KB` : '—'}</td></tr>`
            })
            .join('')}
        </tbody></table></div>
        ${impls
            .map(i => {
                const f = i.lib.find(l => l.path === 'measure/bundle-entry.ts')
                return f
                    ? `<details class="lib-file"><summary>${esc(i.title)}: <code>${f.path}</code></summary><div class="code">${f.html}</div></details>`
                    : ''
            })
            .join('')}`
    } else if (caseId === 'm4-compile-time') {
        const scenarios = runtimeOf(impls[0]!.id)
        const row = (label: string, cell: (implId: string) => string) =>
            `<tr><th scope="row">${label}</th>${impls.map(i => `<td>${cell(i.id)}</td>`).join('')}</tr>`
        body = `${legend()}<div class="table-wrap"><table class="matrix numeric"><thead><tr><th scope="col">scenario</th>${impls.map(i => `<th scope="col">${esc(i.title)}</th>`).join('')}</tr></thead><tbody>
        ${scenarios
            .map(sc =>
                row(
                    `<code>${sc.scenario}</code>${sketchHtml(RUNTIME_SCENARIOS.find(x => x.name === sc.scenario)?.sketch)}`,
                    implId => {
                        const r = runtimeOf(implId).find(x => x.scenario === sc.scenario)
                        if (!r) return ''
                        if (r.outcome !== 'ok')
                            return `<span class="badge badge-unsupported" title="${esc(r.detail ?? '')}">error</span>`
                        return `${ms(r.compileMs)}<div class="small muted">build ${ms(r.buildMs)} · ${r.sqlChars?.toLocaleString()} chars</div>`
                    },
                ),
            )
            .join('')}
        ${row('<code>chain-2000</code> ÷ <code>chain-200</code>', implId => {
            const r = depthRatio(implId)
            return r === null ? '—' : `×${r.toFixed(0)}`
        })}
        ${row('<code>wide-12</code> ÷ <code>wide-12-unshared</code>', implId => {
            const a = compileMs(implId, 'wide-12'),
                b = compileMs(implId, 'wide-12-unshared')
            return a && b ? (a / b).toFixed(2) : '—'
        })}
        </tbody></table></div>`
    } else if (caseId === 'm3-new-op') {
        body = `<div class="columns">${impls
            .map(i => {
                const f = i.lib.find(l => l.path === 'measure/new-op.ts')
                return `<section class="cell"><header class="cell-head"><h3>${esc(i.title)}</h3> ${m3Summary(i.id)}</header>${f ? `<div class="code">${f.html}</div>` : ''}</section>`
            })
            .join('')}</div>`
    }
    return `<h1>${shortId(c.id)}: ${esc(c.title)}</h1><div class="tags">${tagLinks(c.tags)}</div>
    <details class="spec" open><summary>Method</summary>${c.specHtml}</details>${body}`
}

function notFound(): string {
    return '<h1>Not found</h1><p><a href="#matrix">Back to the matrix</a></p>'
}

// --- routing ------------------------------------------------------------------------------

function renderNav(): void {
    nav.innerHTML = [
        '<a href="#matrix">matrix</a>',
        ...results.cases.map(
            c => `<a href="#case-${c.id}" title="${esc(c.title)}">${shortId(c.id)}</a>`,
        ),
        '<span class="sep">|</span>',
        ...impls.map(i => `<a href="#impl-${i.id}">${esc(i.id)}</a>`),
        '<span class="sep">|</span>',
        '<a href="#reqs">requirements</a>',
    ].join('')
}

function route(): void {
    // Plain `#name` hashes only: `case-<id>`, `case-<id>--<impl>_<impl>|all`, `impl-<id>`, `impl-<id>--<case|lib>`, `req-<id>`, `reqs`.
    const hash = location.hash.slice(1)
    const m = /^(case|impl|req)-(.+)$/.exec(hash)
    const view = m ? m[1] : hash === 'reqs' ? 'reqs' : ''
    const [a, b] = m ? m[2]!.split('--') : []
    let html: string
    let scrollTo: string | undefined
    if (!view) html = matrixView()
    else if (view === 'case' && a) html = caseView(a, b)
    else if (view === 'impl' && a) {
        html = implView(a)
        scrollTo = b === 'lib' ? 'lib' : b ? `cell-${a}-${b}` : undefined
    } else if (view === 'req' && a) html = reqView(a)
    else if (view === 'reqs') html = reqIndexView()
    else html = notFound()
    app.innerHTML = html
    const current = !view ? '#matrix' : view === 'reqs' ? '#reqs' : `#${view}-${a}`
    for (const link of nav.querySelectorAll('a'))
        link.classList.toggle('active', link.getAttribute('href') === current)
    if (scrollTo) document.getElementById(scrollTo)?.scrollIntoView()
    else window.scrollTo(0, 0)
    document.title = `${app.querySelector('h1')?.textContent ?? ''} · tybis experiments`
}

// --- hovers ------------------------------------------------------------------------------
// Identifiers in rendered code carry `data-h`, an index into `results.hovers`: what an
// editor shows on hover. The tip stays open while the pointer is on the identifier or
// on the tip itself, so long types can be scrolled and selected.

const tip = document.createElement('div')
tip.className = 'hover-tip'
tip.hidden = true
document.body.append(tip)
let hideTimer: number | undefined
let tipFor: Element | null = null

function showTip(el: HTMLElement): void {
    clearTimeout(hideTimer)
    if (tipFor === el && !tip.hidden) return
    const html = results.hovers[Number(el.dataset.h)]
    if (html === undefined) return
    tipFor = el
    tip.innerHTML = html
    tip.hidden = false
    const r = el.getBoundingClientRect()
    const below = r.bottom + 6
    tip.style.left = `${Math.max(8, Math.min(r.left, innerWidth - tip.offsetWidth - 8))}px`
    tip.style.top =
        below + tip.offsetHeight < innerHeight - 8 || r.top < innerHeight / 2
            ? `${below}px`
            : `${Math.max(8, r.top - tip.offsetHeight - 6)}px`
}
function hideTipSoon(): void {
    clearTimeout(hideTimer)
    hideTimer = window.setTimeout(() => {
        tip.hidden = true
        tipFor = null
    }, 200)
}
app.addEventListener('mouseover', e => {
    const el = (e.target as Element).closest<HTMLElement>('[data-h]')
    if (el) showTip(el)
})
app.addEventListener('mouseout', e => {
    if ((e.target as Element).closest('[data-h]')) hideTipSoon()
})
app.addEventListener('click', e => {
    const el = (e.target as Element).closest<HTMLElement>('[data-h]')
    if (el) showTip(el)
    else if (!tip.hidden) {
        tip.hidden = true
        tipFor = null
    }
})
tip.addEventListener('mouseover', () => clearTimeout(hideTimer))
tip.addEventListener('mouseout', hideTipSoon)
addEventListener(
    'scroll',
    () => {
        tip.hidden = true
        tipFor = null
    },
    { passive: true },
)

renderNav()
addEventListener('hashchange', route)
route()
