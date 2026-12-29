import { emitRust, type RustOptions } from "../backend/rust/emit"
import { check } from "../check/checker"
import type { Module } from "../check/names"
import { checkOwnership } from "../check/ownership"
import { diagnostic, type Diagnostic } from "../diagnostics/diagnostic"
import type { IrProgram } from "../ir/ir"
import { lex } from "../syntax/lexer"
import { parse } from "../syntax/parser"

/** Returns the text of a file, or null when it cannot be read. Paths use `/`. */
export type ReadFile = (path: string) => string | null

export interface Analyzed {
    ir: IrProgram | null
    diagnostics: Diagnostic[]
    /** The text of every file that was read, by path. */
    sources: Map<string, string>
}

/** A file and everything it imports, as a checked program. Stops after the first stage that finds errors. */
export function analyze(path: string, read: ReadFile): Analyzed {
    const sources = new Map<string, string>()
    const modules: Module[] = []
    const diagnostics: Diagnostic[] = []
    const waiting = [tidy(path)]
    while (waiting.length > 0) {
        const next = waiting.shift()!
        if (sources.has(next)) continue
        const source = read(next) ?? ""
        sources.set(next, source)
        const lexed = lex(source, next)
        diagnostics.push(...lexed.diagnostics)
        if (lexed.diagnostics.length > 0) continue
        const { program, diagnostics: wrong } = parse(lexed.tokens)
        diagnostics.push(...wrong)
        const imports = program.imports.map((node) => {
            const file = resolveImport(next, node.from.text)
            if (file !== null && (sources.has(file) || read(file) !== null)) {
                waiting.push(file)
                return file
            }
            const { text, span } = node.from
            const fix = file === null ? 'start it with `./`, as in `"./shapes"`' : text.endsWith(".loha") ? "leave out `.loha`" : "check the name and the folder"
            diagnostics.push(diagnostic("L0501", `there is no file \`${file ?? text}\``, span, fix))
            return null
        })
        modules.push({ path: next, source, program, imports })
    }
    const failed = (all: Diagnostic[]): Analyzed => {
        const order = [...sources.keys()]
        const sorted = all.toSorted((a, b) => order.indexOf(a.span.file) - order.indexOf(b.span.file) || a.span.start - b.span.start)
        return { ir: null, diagnostics: sorted, sources }
    }
    if (diagnostics.length > 0) return failed(diagnostics)
    const checked = check(modules)
    if (checked.diagnostics.length > 0) return failed(checked.diagnostics)
    const ownership = checkOwnership(checked.ir)
    if (ownership.length > 0) return failed(ownership)
    return { ir: checked.ir, diagnostics: [], sources }
}

export function compile(path: string, read: ReadFile, options: RustOptions): Omit<Analyzed, "ir"> & { rust: string | null } {
    const { ir, diagnostics, sources } = analyze(path, read)
    if (ir !== null && !options.test && !ir.functions.some((f) => f.id === "0_main")) {
        const span = { file: path, start: 0, end: 1, line: 1, column: 1 }
        return { rust: null, diagnostics: [diagnostic("L0412", "this program has no `main` function", span, "add `function main(): void { ... }`, or use `loha test`")], sources }
    }
    return { rust: ir === null ? null : emitRust(ir, options), diagnostics, sources }
}

function resolveImport(from: string, text: string): string | null {
    if (!text.startsWith("./") && !text.startsWith("../")) return null
    return `${tidy([...from.split("/").slice(0, -1), text].join("/"))}.loha`
}

/** The same path without `.` and with `..` worked out, so that each file has one name. */
function tidy(path: string): string {
    const parts: string[] = []
    for (const part of path.split("/")) {
        if (part === "..") {
            if (parts.length === 0 || parts.at(-1) === "..") parts.push("..")
            else parts.pop()
        } else if (part !== ".") parts.push(part)
    }
    return parts.join("/")
}
