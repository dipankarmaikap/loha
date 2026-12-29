import type { Diagnostic } from "../diagnostics/diagnostic"
import { lex } from "../syntax/lexer"
import { parse, type Layout, type Role } from "../syntax/parser"
import type { Comment, Token } from "../syntax/token"

export type Formatted = { ok: true; text: string } | { ok: false; diagnostics: Diagnostic[] }

/**
 * One style without settings. Statements, blocks, spaces and indentation are
 * decided here. Inside a statement, the line breaks of the author stay.
 */
export function format(source: string, file: string): Formatted {
    const before = read(source, file)
    if (before.diagnostics.length > 0) return { ok: false, diagnostics: before.diagnostics }
    const items = arrange(source, before.tokens, before.comments, before.layout)
    const text = new Printer(source, items, before.comments, before.layout).print()

    // Source code is worth more than its looks, so nothing is returned that says something else.
    const after = read(text, file)
    if (after.diagnostics.length > 0 || meaning(before) !== meaning(after)) {
        throw new Error(`formatting \`${file}\` would change what it says. The file was not changed`)
    }
    const ending = /\r?\n/.exec(source)?.[0] ?? "\n"
    return { ok: true, text: text.replaceAll("\n", ending) }
}

function read(source: string, file: string) {
    const { tokens, comments, diagnostics } = lex(source, file)
    // The parser changes its list of tokens where `>>` closes two types.
    const parsed = parse([...tokens])
    return { tokens, comments, layout: parsed.layout, program: parsed.program, diagnostics: [...diagnostics, ...parsed.diagnostics] }
}

/** Everything but positions, spaces and line breaks. */
function meaning({ program, comments }: { program: unknown; comments: Comment[] }): string {
    const plain = (key: string, value: unknown) => (key === "span" ? undefined : typeof value === "bigint" ? `${value}n` : value)
    return JSON.stringify([program, comments.map((c) => c.text.split("\n").map((l) => l.trim()))], plain)
}

/** A token as it will be written. A backtick text is one item, kept as it is. */
interface Item {
    text: string
    kind: Token["kind"]
    start: number
    end: number
    role: Role | null
    /** For an opening bracket. */
    group: Group | null
    /** For a closing bracket. */
    closes: Group | null
}

interface Group {
    /** Null for parentheses that only hold things together. */
    role: Role | null
    empty: boolean
    /** The content starts on a line of its own. */
    broken: boolean
}

const openers = new Set(["(", "[", "{"])
const closers = new Set([")", "]", "}"])

/** Finds the brackets that belong together, and adds or removes separators at the end of a list. */
function arrange(source: string, tokens: Token[], comments: Comment[], layout: Layout): Item[] {
    const all: Item[] = []
    for (let i = 0; tokens[i]!.kind !== "end"; i++) {
        const { kind, span } = tokens[i]!
        let end = span.end
        if (kind === "templateStart") {
            for (let open = 1; open > 0; ) {
                const next = tokens[++i]!
                if (next.kind === "templateStart") open++
                if (next.kind === "templateEnd") open--
                end = next.span.end
            }
        }
        const raw = source.slice(span.start, end)
        const text = kind === "string" ? quoted(raw) : kind === "templateStart" ? raw.replaceAll("\r\n", "\n") : raw
        all.push({ text, kind, start: span.start, end, role: layout.roles.get(span.start) ?? null, group: null, closes: null })
    }

    const items: Item[] = []
    const open: Group[] = []
    all.forEach((item, i) => {
        const last = items.at(-1)
        const symbol = item.kind === "symbol"
        if (item.role === "extra") return
        if (item.role === "unfinished") item.text += ";"
        if (symbol && item.text === "," && open.at(-1)?.role === "fields") item.text = ";"
        if (item.role === "typeClose") {
            // `>>` closes two types at once.
            for (const _ of item.text) item.closes = open.pop()!
        } else if (symbol && (openers.has(item.text) || item.role === "typeOpen")) {
            const next = all[i + 1]!
            const comment = comments.find((c) => c.span.start >= item.end && c.span.start < next.start)
            const empty = closers.has(next.text) && next.kind === "symbol" && comment === undefined
            const code = item.role === "block" || item.role === "switch"
            const broken = !empty && (code || source.slice(item.end, comment?.span.start ?? next.start).includes("\n"))
            item.group = { role: item.role, empty, broken }
            open.push(item.group)
        } else if (symbol && closers.has(item.text[0]!)) {
            const group = open.pop()!
            item.closes = group
            const separator = group.role === "list" ? "," : group.role === "fields" ? ";" : null
            if (separator !== null && last !== undefined && last.group === null) {
                const has = last.kind === "symbol" && last.text === separator
                if (has && !group.broken) items.pop()
                if (!has && group.broken) last.text += separator
            }
        }
        items.push(item)
    })
    return items
}

function quoted(raw: string): string {
    if (raw.startsWith('"')) return raw
    return `"${raw.slice(1, -1).replace(/\\[^]|"/g, (c) => (c === "\\'" ? "'" : c === '"' ? '\\"' : c))}"`
}

interface Frame {
    group: Group | null
    /** The indentation of the line with the opening bracket. */
    base: number
    /** The indentation of the statement that is being written. */
    statement: number
}

interface Line {
    indent: number
    code: string
    /** A `//` comment after the code. */
    comment: string | null
}

const step = 2
const operators = new Set(["||", "&&", "|", "^", "&", "===", "!==", "<", ">", "<=", ">=", "<<", ">>", "+", "-", "*", "/", "%"])
const breakAfter = new Set([...operators, ",", "=>", "=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="])

class Printer {
    private readonly lines: Line[] = []
    private readonly frames: Frame[] = [{ group: null, base: -step, statement: 0 }]
    /** Where a bracket that opens now belongs. */
    private indent = 0
    private promised = false
    private declared: string | null = null

    constructor(
        private readonly source: string,
        private readonly items: Item[],
        private readonly comments: Comment[],
        private readonly layout: Layout,
    ) {}

    print(): string {
        let comment = 0
        for (let i = 0; i <= this.items.length; i++) {
            const item = this.items[i] ?? null
            const last = this.items[i - 1] ?? null
            const between: Comment[] = []
            while (comment < this.comments.length && this.comments[comment]!.span.start < (item?.start ?? Infinity)) {
                const next = this.comments[comment++]!
                // The ones inside a backtick text were written with it.
                if (last === null || next.span.start >= last.end) between.push(next)
            }
            this.gap(last, between, item)
            if (item !== null) this.write(item)
        }
        this.align()
        return this.lines.map((l) => (l.code === "" && l.comment === null ? "" : " ".repeat(l.indent) + l.code + (l.comment ?? "")) + "\n").join("")
    }

    private write(item: Item): void {
        const start = this.layout.starts.get(item.start)
        if (start !== undefined) this.frame.statement = this.indentOf(null, item)
        if (this.frames.length === 1 && start !== undefined) this.declared = start
        if (item.role === "promise") {
            this.promised = true
            this.frame.statement = step
        }
        if (item.role === "block" && this.promised) {
            this.promised = false
            this.frame.statement = 0
        }
        if (item.closes !== null) {
            // `>>` closes two types at once.
            const count = item.role === "typeClose" ? item.end - item.start : 1
            for (let n = 0; n < count; n++) this.indent = this.frames.pop()!.base
        }
        this.lines.at(-1)!.code += item.text
        if (item.group !== null) this.frames.push({ group: item.group, base: this.indent, statement: this.indent + step })
    }

    /** Writes the comments, spaces and line breaks between two tokens. */
    private gap(last: Item | null, comments: Comment[], item: Item | null): void {
        const start = item === null ? undefined : this.layout.starts.get(item.start)
        // Functions stand apart from what is around them, together with their comments.
        let apart = last !== null && this.frames.length === 1 && start !== undefined && (start === "function" || this.declared === "function")
        const inside = this.indentOf(last, item, true)
        let from = last?.end ?? 0
        let previous: Comment | null = null
        let ownLine = false
        const breakLine = (indent: number, to: number, mayBeEmpty: boolean) => {
            const empty = this.source.slice(from, to).split("\n").length > 2 && (previous !== null || last?.group == null)
            if (this.lines.length > 0 && (apart || (empty && mayBeEmpty))) this.lines.push({ indent: 0, code: "", comment: null })
            apart = false
            this.lines.push({ indent, code: "", comment: null })
        }
        for (const comment of comments) {
            const { span } = comment
            const long = comment.text.startsWith("/*")
            ownLine = this.lines.length === 0 || (previous !== null && previous.text.startsWith("//")) || this.source.slice(from, span.start).includes("\n")
            if (ownLine) breakLine(inside, span.start, true)
            const line = this.lines.at(-1)!
            const text = long ? tidyComment(comment.text, line.indent) : comment.text.trimEnd()
            const tight = previous === null && (last?.text === "(" || last?.text === "[")
            if (long) line.code += (ownLine || tight ? "" : " ") + text
            else if (ownLine) line.code += text
            else line.comment = ` ${text}`
            previous = comment
            from = span.end
        }
        if (item === null) return
        const newline = this.source.slice(from, item.start).includes("\n")
        const together = previous !== null && ownLine && !newline
        if (previous?.text.startsWith("//") || (!together && (this.mustBreak(last, item) || (newline && (ownLine || mayBreak(last, item)))))) {
            const separated = last?.kind === "symbol" && (last.text.endsWith(",") || last.text.endsWith(";"))
            const mayBeEmpty = item.closes === null && item.role !== "promise" && (start !== undefined || separated || previous !== null)
            const indent = this.indentOf(last, item)
            breakLine(indent, item.start, mayBeEmpty)
            this.indent = indent
        } else if (previous !== null) {
            if (item.closes?.role === "block" || !/^[)\],;]/.test(item.text)) this.lines.at(-1)!.code += " "
        } else if (last !== null && hasSpace(last, item, this.items[this.items.indexOf(last) - 1] ?? null)) {
            this.lines.at(-1)!.code += " "
        }
    }

    private mustBreak(last: Item | null, item: Item): boolean {
        if (last === null || this.layout.starts.has(item.start) || item.role === "promise") return true
        if (item.role === "block" && this.promised) return true
        return (last.group ?? item.closes)?.broken ?? false
    }

    /** The indentation of a line that starts with `item`, or of a comment in front of it. */
    private indentOf(last: Item | null, item: Item | null, comment = false): number {
        const { group, base, statement } = this.frame
        if (item === null) return 0
        if (item.closes !== null) {
            if (!comment) return base
            return base + (group?.role === "switch" && last?.group == null ? 2 * step : step)
        }
        const start = this.layout.starts.get(item.start)
        if (start !== undefined) return base + (start === "statement" && group?.role === "switch" ? 2 * step : step)
        if (item.role === "promise") return step
        if (item.role === "block" && this.promised) return 0
        if (group === null || group.role === "block" || group.role === "switch") {
            const heads = item.role === "block" || item.role === "switch" || item.text === "else" || item.text === "catch"
            return statement + (heads ? 0 : step)
        }
        const first = last?.group === group || (last?.kind === "symbol" && /[,;]$/.test(last.text))
        return base + (first || !group.broken ? step : 2 * step)
    }

    private get frame(): Frame {
        return this.frames.at(-1)!
    }

    /** Puts the comments of lines that follow each other in one column. */
    private align(): void {
        const width = (line: Line) => line.indent + [...line.code.split("\n").at(-1)!].length
        for (let i = 0; i < this.lines.length; i++) {
            let end = i
            while (this.lines[end]?.comment != null && this.lines[end]!.indent === this.lines[i]!.indent) end++
            const group = this.lines.slice(i, end)
            const most = Math.max(...group.map(width))
            for (const line of group) line.comment = " ".repeat(most - width(line)) + line.comment
            if (end > i) i = end - 1
        }
    }
}

/** Whether a line break that the author wrote here can stay. */
function mayBreak(last: Item | null, item: Item): boolean {
    if (item.closes !== null || last === null || last.role === "prefix") return false
    if (last.kind === "symbol" && last.role === null && (breakAfter.has(last.text) || last.text === ";")) return true
    return item.kind === "symbol" && item.role === null && (operators.has(item.text) || item.text === ".")
}

function hasSpace(last: Item, item: Item, before: Item | null): boolean {
    if (last.group !== null) return last.text === "{" && !last.group.empty
    if (item.closes !== null) return item.text.startsWith("}")
    // `--` would be another symbol.
    if (last.role === "prefix") return last.text === "-" && item.text === "-"
    if (item.kind === "symbol" && [",", ";", ":", "."].includes(item.text)) return false
    if (last.kind === "symbol" && last.text === ".") return false
    if (item.role === "index" || item.role === "typeOpen") return false
    if (item.role === "list" && item.text === "(") {
        if (last.role === "word" || last.role === "promise") return true
        const field = before?.kind === "symbol" && before.text === "."
        return !(last.kind === "name" || last.closes !== null || field || last.kind === "string" || last.kind === "templateStart")
    }
    return true
}

/** Moves a comment of more lines along with the code, when each line starts with `*`. */
function tidyComment(text: string, indent: number): string {
    const [first, ...rest] = text.replaceAll("\r\n", "\n").split("\n").map((l) => l.trimEnd())
    const starred = rest.every((l) => l.trimStart().startsWith("*"))
    return [first, ...rest.map((l) => (starred ? `${" ".repeat(indent + 1)}${l.trimStart()}` : l))].join("\n")
}
