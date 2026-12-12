// Collects everything the comparison site shows into site/public/generated/results.json.
//
//   tsx scripts/build-results.ts                        # run tests and measurements
//   tsx scripts/build-results.ts --reuse-measurements   # keep site/public/generated/measurements.json if present
//
// For each implementation × use case it records the test outcomes (vitest JSON
// reporter), the `meta` export, and the test file rendered with shiki. The rendering
// is annotated with what the type checker says:
//   - the error each `@ts-expect-error` suppresses, found by checking a copy of the
//     file with the directives blanked out;
//   - the type at each `// ^?` marker, from the language service's quick info;
//   - a hover for every identifier: its quick info and docstring, as an editor shows
//     them. Hovers are deduplicated into `Results.hovers` and referenced from the
//     rendered code by index (`data-h`).

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { marked } from 'marked'
import { createHighlighter, type ShikiTransformer } from 'shiki'
import ts from 'typescript'
import { CASES } from '../use-cases/index.js'
import type { Measurements } from './measure.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const implDir = join(root, 'implementations')
const genDir = join(root, 'site', 'public', 'generated')
const prdPath = join(root, '..', '..', 'docs', 'op-compilation', 'prd.md')
const reuseMeasurements = process.argv.includes('--reuse-measurements')

// --- Types written to results.json ------------------------------------------------

export interface Annotation {
    readonly line: number
    readonly kind: 'error' | 'query'
    readonly text: string
}
export interface TestOutcome {
    readonly name: string
    readonly state: 'passed' | 'failed' | 'skipped'
    readonly message?: string
}
export interface CellResult {
    readonly status: 'full' | 'partial' | 'unsupported' | 'missing'
    readonly notes?: string
    readonly tests: readonly TestOutcome[]
    readonly codeHtml: string
    readonly annotations: readonly Annotation[]
}
export interface SourceFile {
    readonly path: string
    readonly html: string
}
export interface ImplementationResult {
    readonly id: string
    readonly title: string
    readonly readmeHtml: string
    readonly lib: readonly SourceFile[]
    readonly cells: Readonly<Record<string, CellResult>>
    /** Errors in the implementation's tsconfig outside `@ts-expect-error` lines. */
    readonly typeErrors: readonly string[]
}
export interface Requirement {
    readonly id: string
    readonly slug: string
    readonly group: string
    readonly html: string
}
export interface Results {
    readonly generatedAt: string
    /** Hover contents as HTML, referenced by index from `data-h` attributes in rendered code. */
    readonly hovers: readonly string[]
    readonly requirements: readonly Requirement[]
    readonly cases: readonly ((typeof CASES)[number] & { readonly specHtml: string })[]
    readonly implementations: readonly ImplementationResult[]
    readonly measurements: Measurements
}

// --- Tests -----------------------------------------------------------------------------

interface VitestJson {
    testResults: {
        name: string
        assertionResults: {
            title: string
            ancestorTitles: string[]
            status: string
            failureMessages: string[]
        }[]
    }[]
}

function runTests(): Map<string, TestOutcome[]> {
    const out = join(root, '.tmp', 'vitest.json')
    mkdirSync(dirname(out), { recursive: true })
    try {
        execFileSync(
            join(root, 'node_modules', '.bin', 'vitest'),
            ['--run', '--reporter=json', `--outputFile=${out}`],
            { cwd: root, stdio: 'ignore' },
        )
    } catch {
        // Failures are recorded in the report.
    }
    const report = JSON.parse(readFileSync(out, 'utf8')) as VitestJson
    const byFile = new Map<string, TestOutcome[]>()
    for (const file of report.testResults) {
        byFile.set(
            relative(root, file.name),
            file.assertionResults.map(a => ({
                name: a.title,
                state:
                    a.status === 'passed' ? 'passed' : a.status === 'failed' ? 'failed' : 'skipped',
                ...(a.failureMessages.length
                    ? { message: a.failureMessages.join('\n').split('\n').slice(0, 6).join('\n') }
                    : {}),
            })),
        )
    }
    return byFile
}

// --- `meta` exports ----------------------------------------------------------------------

function stringValue(e: ts.Expression): string | undefined {
    if (ts.isStringLiteralLike(e)) return e.text
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const l = stringValue(e.left),
            r = stringValue(e.right)
        return l !== undefined && r !== undefined ? l + r : undefined
    }
    if (ts.isParenthesizedExpression(e)) return stringValue(e.expression)
    return undefined
}

function readMeta(path: string, source: string): { status: CellResult['status']; notes?: string } {
    const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
    for (const stmt of sf.statements) {
        if (!ts.isVariableStatement(stmt)) continue
        for (const decl of stmt.declarationList.declarations) {
            if (
                !ts.isIdentifier(decl.name) ||
                decl.name.text !== 'meta' ||
                !decl.initializer ||
                !ts.isObjectLiteralExpression(decl.initializer)
            )
                continue
            const props = new Map(
                decl.initializer.properties
                    .filter(ts.isPropertyAssignment)
                    .map(p => [p.name.getText(sf), stringValue(p.initializer)]),
            )
            const status = props.get('status') as CellResult['status'] | undefined
            const notes = props.get('notes')
            return { status: status ?? 'missing', ...(notes ? { notes } : {}) }
        }
    }
    return { status: 'missing', notes: 'The test file has no `meta` export.' }
}

// --- Type annotations ----------------------------------------------------------------

const DIRECTIVE = '@ts-expect-error'
const QUERY = /^(\s*)\/\/(\s*)\^\?\s*$/

function blankDirectives(text: string): string {
    return text.split(DIRECTIVE).join(' '.repeat(DIRECTIVE.length))
}

function lineStarts(text: string): number[] {
    const starts = [0]
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1)
    return starts
}

class Checker {
    private readonly overrides = new Map<string, string>()
    private readonly versions = new Map<string, number>()
    private readonly service: ts.LanguageService
    private readonly parsed: ts.ParsedCommandLine

    constructor(tsconfig: string) {
        const config = ts.readConfigFile(tsconfig, ts.sys.readFile)
        this.parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(tsconfig))
        const host: ts.LanguageServiceHost = {
            getScriptFileNames: () => this.parsed.fileNames,
            getScriptVersion: f => String(this.versions.get(f) ?? 0),
            getScriptSnapshot: f => {
                const text = this.overrides.get(f) ?? ts.sys.readFile(f)
                return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text)
            },
            getCurrentDirectory: () => dirname(tsconfig),
            getCompilationSettings: () => this.parsed.options,
            getDefaultLibFileName: o => ts.getDefaultLibFilePath(o),
            fileExists: ts.sys.fileExists,
            readFile: f => this.overrides.get(f) ?? ts.sys.readFile(f),
            readDirectory: ts.sys.readDirectory,
            directoryExists: ts.sys.directoryExists,
            getDirectories: ts.sys.getDirectories,
        }
        this.service = ts.createLanguageService(host, ts.createDocumentRegistry())
    }

    /** All errors in the project, as printed by tsc. */
    projectErrors(): string[] {
        const program = this.service.getProgram()!
        return ts.getPreEmitDiagnostics(program).map(d => {
            const msg = ts.flattenDiagnosticMessageText(d.messageText, '\n')
            if (!d.file || d.start === undefined) return msg
            const { line } = d.file.getLineAndCharacterOfPosition(d.start)
            return `${relative(root, d.file.fileName)}:${line + 1}: ${msg}`
        })
    }

    /** The quick info for every identifier in `file`, keyed by the identifier's start offset. */
    hovers(file: string): Map<number, { readonly length: number; readonly id: number }> {
        const out = new Map<number, { readonly length: number; readonly id: number }>()
        const source = this.service.getProgram()?.getSourceFile(file)
        if (!source) return out
        const visit = (node: ts.Node): void => {
            if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
                const start = node.getStart(source)
                const info = this.service.getQuickInfoAtPosition(file, start)
                if (info) out.set(start, { length: node.getWidth(source), id: hoverId(info) })
            }
            ts.forEachChild(node, visit)
        }
        visit(source)
        return out
    }

    annotate(file: string): Annotation[] {
        const text = readFileSync(file, 'utf8')
        const starts = lineStarts(text)
        const lines = text.split('\n')
        const annotations: Annotation[] = []

        // Queries: the type of whatever sits above the caret on the previous line.
        lines.forEach((line, i) => {
            const m = QUERY.exec(line)
            if (!m || i === 0) return
            const col = line.indexOf('^')
            const pos = starts[i - 1]! + col
            const info = this.service.getQuickInfoAtPosition(file, pos)
            if (info)
                annotations.push({
                    line: i + 1,
                    kind: 'query',
                    text: ts.displayPartsToString(info.displayParts),
                })
        })

        // Suppressed errors: check a copy with the directives blanked out.
        const directiveLines = new Set(
            lines.flatMap((l, i) => (l.includes(DIRECTIVE) ? [i + 1] : [])),
        )
        if (directiveLines.size) {
            this.overrides.set(file, blankDirectives(text))
            this.versions.set(file, (this.versions.get(file) ?? 0) + 1)
            const diags = this.service.getSemanticDiagnostics(file)
            this.overrides.delete(file)
            this.versions.set(file, (this.versions.get(file) ?? 0) + 1)
            for (const d of diags) {
                if (d.start === undefined) continue
                const line = d.file!.getLineAndCharacterOfPosition(d.start).line + 1
                // A directive applies to the next line; report the error below it.
                if (!directiveLines.has(line - 1)) continue
                annotations.push({
                    line,
                    kind: 'error',
                    text: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
                })
            }
        }
        return annotations.sort((a, b) => a.line - b.line)
    }
}

// --- Rendering ---------------------------------------------------------------------------

const highlighter = await createHighlighter({
    themes: ['github-light', 'github-dark'],
    langs: ['typescript'],
})

const hovers: string[] = []
const hoverIds = new Map<string, number>()

/** Docstring parts as markdown, with `{@link X}` written as code. */
function docText(parts: readonly ts.SymbolDisplayPart[] | undefined): string {
    return (parts ?? [])
        .map(p => (p.kind === 'link' ? '' : p.kind === 'linkName' ? `\`${p.text}\`` : p.text))
        .join('')
}

/** Index into `hovers` of the HTML for one quick info: the signature, then the docstring and its tags. */
function hoverId(info: ts.QuickInfo): number {
    const signature = ts.displayPartsToString(info.displayParts)
    const doc = docText(info.documentation)
    const tags = (info.tags ?? []).map(t => {
        const text = docText(t.text)
        if (t.name === 'example')
            return `*@example*\n\n\`\`\`ts\n${text.replace(/^```\w*\n?|```$/g, '').trim()}\n\`\`\``
        return `*@${t.name}* ${text}`
    })
    const key = [signature, doc, ...tags].join('\u0000')
    const known = hoverIds.get(key)
    if (known !== undefined) return known
    const sig = `<pre class="hover-sig">${escapeHtml(signature)}</pre>`
    const body = [doc, ...tags].filter(Boolean).join('\n\n')
    const html =
        sig + (body ? `<div class="hover-doc">${marked.parse(body, { async: false })}</div>` : '')
    hovers.push(html)
    hoverIds.set(key, hovers.length - 1)
    return hovers.length - 1
}

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

type Hovers = ReadonlyMap<number, { readonly length: number; readonly id: number }>

function render(
    code: string,
    annotations: readonly Annotation[] = [],
    hoverAt: Hovers = new Map(),
): string {
    // Identifier boundaries, so each identifier becomes its own token and can carry a hover.
    const cuts = new Set<number>()
    for (const [start, h] of hoverAt) {
        cuts.add(start)
        cuts.add(start + h.length)
    }
    const splitter: ShikiTransformer = {
        tokens(lines) {
            return lines.map(line =>
                line.flatMap(token => {
                    const pieces = []
                    let from = 0
                    for (let i = 1; i < token.content.length; i++) {
                        if (!cuts.has(token.offset + i)) continue
                        pieces.push({
                            ...token,
                            content: token.content.slice(from, i),
                            offset: token.offset + from,
                        })
                        from = i
                    }
                    pieces.push({
                        ...token,
                        content: token.content.slice(from),
                        offset: token.offset + from,
                    })
                    return pieces
                }),
            )
        },
        span(node, _line, _col, _lineElement, token) {
            const h = hoverAt.get(token.offset)
            if (h && h.length === token.content.length) node.properties['data-h'] = h.id
        },
    }
    const byLine = new Map<number, Annotation[]>()
    for (const a of annotations) byLine.set(a.line, [...(byLine.get(a.line) ?? []), a])
    const transformer: ShikiTransformer = {
        line(node, line) {
            const notes = byLine.get(line)
            if (!notes) return
            for (const n of notes) {
                if (n.kind === 'query') {
                    // Replace the `// ^?` marker line with the type it asks for.
                    this.addClassToHast(node, 'has-query')
                }
                node.children.push({
                    type: 'element',
                    tagName: 'span',
                    properties: { class: `annotation annotation-${n.kind}` },
                    children: [{ type: 'text', value: n.text }],
                })
            }
            if (notes.some(n => n.kind === 'error')) this.addClassToHast(node, 'has-error')
        },
    }
    return highlighter.codeToHtml(code, {
        lang: 'typescript',
        themes: { light: 'github-light', dark: 'github-dark' },
        defaultColor: false,
        transformers: [splitter, transformer],
    })
}

// --- Requirements and specs ----------------------------------------------------------

function readRequirements(): Requirement[] {
    const text = readFileSync(prdPath, 'utf8')
    const out: Requirement[] = []
    let group = ''
    const sections = text.split(/^(?=#{3,4} )/m)
    for (const section of sections) {
        const g = /^### (.+)$/m.exec(section)
        if (g && !section.startsWith('####')) group = g[1]!.trim()
        const m = /^#### (R\d+)\. (\S+)\s*\n([\s\S]*)$/.exec(section)
        if (!m) continue
        const body = m[3]!.split(/^## /m)[0]!
        out.push({ id: m[1]!, slug: m[2]!, group, html: marked.parse(body, { async: false }) })
    }
    return out
}

function readCases() {
    return CASES.map(c => {
        const spec = join(root, 'use-cases', c.id, 'spec.md')
        // The page shows the title itself, so drop the spec's own heading.
        const text = existsSync(spec) ? readFileSync(spec, 'utf8').replace(/^# .+\n/, '') : ''
        return { ...c, specHtml: marked.parse(text, { async: false }) }
    })
}

// --- Main ------------------------------------------------------------------------------

function title(readme: string, fallback: string): string {
    return /^# (.+)$/m.exec(readme)?.[1]?.trim() ?? fallback
}

function listTs(dir: string): string[] {
    if (!existsSync(dir)) return []
    return readdirSync(dir)
        .filter(f => f.endsWith('.ts'))
        .sort()
        .map(f => join(dir, f))
}

const measurementsFile = join(genDir, 'measurements.json')
if (!reuseMeasurements || !existsSync(measurementsFile)) {
    execFileSync(join(root, 'node_modules', '.bin', 'tsx'), [join(root, 'scripts', 'measure.ts')], {
        cwd: root,
        stdio: 'inherit',
    })
}
const measurements = JSON.parse(readFileSync(measurementsFile, 'utf8')) as Measurements

console.log('running tests')
const tests = runTests()

const implementations: ImplementationResult[] = []
for (const id of readdirSync(implDir).sort()) {
    const dir = join(implDir, id)
    if (!existsSync(join(dir, 'tsconfig.json'))) continue
    console.log(`checking ${id}`)
    const checker = new Checker(join(dir, 'tsconfig.json'))
    const readme = existsSync(join(dir, 'README.md'))
        ? readFileSync(join(dir, 'README.md'), 'utf8')
        : ''
    const cells: Record<string, CellResult> = {}
    for (const c of CASES.filter(c => c.kind === 'use-case')) {
        const file = join(dir, `${c.id}.test.ts`)
        if (!existsSync(file)) {
            cells[c.id] = { status: 'missing', tests: [], codeHtml: '', annotations: [] }
            continue
        }
        const source = readFileSync(file, 'utf8')
        const annotations = checker.annotate(file)
        cells[c.id] = {
            ...readMeta(file, source),
            tests: tests.get(relative(root, file)) ?? [],
            codeHtml: render(source, annotations, checker.hovers(file)),
            annotations,
        }
    }
    const lib = [...listTs(join(dir, 'lib')), ...listTs(join(dir, 'measure'))].map(f => ({
        path: relative(dir, f),
        html: render(readFileSync(f, 'utf8'), [], checker.hovers(f)),
    }))
    implementations.push({
        id,
        title: title(readme, id),
        readmeHtml: marked.parse(readme.replace(/^# .+\n/, ''), { async: false }),
        lib,
        cells,
        typeErrors: checker.projectErrors(),
    })
}

const results: Results = {
    generatedAt: new Date().toISOString(),
    hovers,
    requirements: readRequirements(),
    cases: readCases(),
    implementations,
    measurements,
}
mkdirSync(genDir, { recursive: true })
writeFileSync(join(genDir, 'results.json'), JSON.stringify(results))
console.log(`wrote ${relative(root, join(genDir, 'results.json'))}`)
