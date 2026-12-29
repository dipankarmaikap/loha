import { diagnostic, type Diagnostic } from "../diagnostics/diagnostic"
import type { Span } from "../diagnostics/span"
import { keywords, symbols, type Comment, type Token, type TokenKind } from "./token"

export function lex(source: string, file: string): { tokens: Token[]; comments: Comment[]; diagnostics: Diagnostic[] } {
    const lexer = new Lexer(source, file)
    lexer.run()
    return { tokens: lexer.tokens, comments: lexer.comments, diagnostics: lexer.diagnostics }
}

const isDigit = (c: string) => c >= "0" && c <= "9"
const isNameStart = (c: string) => /^[A-Za-z_]$/.test(c)
const isNamePart = (c: string) => /^[A-Za-z0-9_]$/.test(c)

type Mark = Omit<Span, "end">

class Lexer {
    readonly tokens: Token[] = []
    /** Only the formatter needs them. */
    readonly comments: Comment[] = []
    readonly diagnostics: Diagnostic[] = []
    private at = 0
    private line = 1
    private lineStart = 0
    /** Open backtick texts. The number counts braces open inside the current `${ }`; null means plain text. */
    private readonly templates: { mark: Mark; braces: number | null }[] = []

    constructor(private readonly source: string, private readonly file: string) {}

    run(): void {
        while (this.at < this.source.length) {
            const template = this.templates.at(-1)
            if (template !== undefined && template.braces === null) this.templateText()
            else this.token()
        }
        const open = this.templates[0]
        if (open !== undefined) {
            this.fail("L0102", "this text is never closed", { ...open.mark, end: open.mark.start + 1 }, "add a closing backtick")
        }
        this.push("end", "", this.mark())
    }

    private token(): void {
        const c = this.peek()
        const mark = this.mark()
        if (c === "\n") return this.newline()
        if (c === " " || c === "\t" || c === "\r" || c === "\uFEFF") {
            this.at++
            return
        }
        if (this.source.startsWith("//", this.at)) {
            while (this.at < this.source.length && this.peek() !== "\n") this.at++
            return this.comment(mark)
        }
        if (this.source.startsWith("/*", this.at)) return this.blockComment()
        if (isDigit(c)) return this.number()
        if (c === '"' || c === "'") return this.string(c)
        if (c === "`") {
            this.at++
            this.templates.push({ mark, braces: null })
            return this.push("templateStart", "`", mark)
        }
        if (isNameStart(c)) {
            while (isNamePart(this.peek())) this.at++
            const text = this.source.slice(mark.start, this.at)
            return this.push(keywords.has(text) ? "keyword" : "name", text, mark)
        }

        const template = this.templates.at(-1)
        if (template !== undefined && template.braces !== null) {
            if (c === "{") template.braces++
            if (c === "}" && template.braces-- === 0) {
                template.braces = null
                this.at++
                return this.push("holeEnd", "}", mark)
            }
        }

        const symbol = symbols.find((s) => this.source.startsWith(s, this.at))
        if (symbol !== undefined) {
            this.at += symbol.length
            return this.push("symbol", symbol, mark)
        }
        const whole = String.fromCodePoint(this.source.codePointAt(this.at)!)
        this.at += whole.length
        this.fail("L0101", `\`${whole}\` is not expected here`, this.span(mark))
    }

    private number(): void {
        const mark = this.mark()
        // Take everything that could belong to the number, then check it as a whole.
        while (isNamePart(this.peek()) || (this.peek() === "." && isDigit(this.peek(1)) && !this.source.slice(mark.start, this.at).includes("."))) {
            this.at++
            const soFar = this.source.slice(mark.start, this.at)
            if (/^[0-9][0-9_.]*[eE]$/.test(soFar) && /[+-]/.test(this.peek())) this.at++
        }
        const text = this.source.slice(mark.start, this.at)
        const digits = "[0-9]+(_[0-9]+)*"
        if (/^0[0-9_]/.test(text)) {
            this.fail("L0105", `\`${text}\` cannot start with 0`, this.span(mark), "remove the 0 at the start")
        } else if (new RegExp(`^(${digits}|0[xX][0-9a-fA-F]+(_[0-9a-fA-F]+)*|0[bB][01]+(_[01]+)*)$`).test(text)) {
            return this.push("int", text.replaceAll("_", ""), mark)
        } else if (new RegExp(`^${digits}(\\.${digits})?([eE][+-]?[0-9]+)?$`).test(text)) {
            return this.push("float", text.replaceAll("_", ""), mark)
        } else {
            this.fail("L0105", `\`${text}\` is not a number`, this.span(mark))
        }
        this.push("int", "0", mark)
    }

    private string(quote: string): void {
        const mark = this.mark()
        this.at++
        let text = ""
        while (this.peek() !== quote) {
            if (this.at >= this.source.length || this.peek() === "\n") {
                this.fail("L0102", "this text is never closed", this.span(mark), `add a closing ${quote}`)
                break
            }
            text += this.peek() === "\\" ? this.escape() : this.source[this.at++]
        }
        if (this.peek() === quote) this.at++
        this.push("string", text, mark)
    }

    private templateText(): void {
        const mark = this.mark()
        let text = ""
        while (this.at < this.source.length && this.peek() !== "`" && !this.source.startsWith("${", this.at)) {
            if (this.peek() === "\\") text += this.escape()
            else if (this.peek() === "\n") {
                text += "\n"
                this.newline()
            } else if (this.source.startsWith("\r\n", this.at)) this.at++
            else text += this.source[this.at++]
        }
        if (text !== "") this.push("templateText", text, mark)
        const next = this.mark()
        if (this.peek() === "`") {
            this.at++
            this.templates.pop()
            this.push("templateEnd", "`", next)
        } else if (this.at < this.source.length) {
            this.at += 2
            this.templates.at(-1)!.braces = 0
            this.push("holeStart", "${", next)
        }
    }

    private escape(): string {
        const mark = this.mark()
        const rest = this.source.slice(this.at, this.at + 12)
        const simple: Record<string, string> = {
            n: "\n", t: "\t", r: "\r", "0": "\0", "\\": "\\", '"': '"', "'": "'", "`": "`", $: "$",
        }
        const one = simple[rest[1] ?? ""]
        if (one !== undefined) {
            this.at += 2
            return one
        }
        // Two \u escapes can form one character, as in JavaScript.
        const pair = /^\\u([dD][89abAB][0-9a-fA-F]{2})\\u([dD][c-fC-F][0-9a-fA-F]{2})/.exec(rest)
        if (pair !== null) {
            this.at += pair[0].length
            return String.fromCharCode(parseInt(pair[1]!, 16), parseInt(pair[2]!, 16))
        }
        const code = /^\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|u\{([0-9a-fA-F]{1,6})\})/.exec(rest)
        const value = code === null ? NaN : parseInt(code[1] ?? code[2] ?? code[3]!, 16)
        if (code !== null && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)) {
            this.at += code[0].length
            return String.fromCodePoint(value)
        }
        this.at += code?.[0].length ?? (rest[1] === undefined || rest[1] === "\n" ? 1 : 2)
        this.fail("L0104", `\`${this.source.slice(mark.start, this.at)}\` is not a known escape`, this.span(mark), "write `\\\\` for a backslash")
        return ""
    }

    private blockComment(): void {
        const mark = this.mark()
        this.at += 2
        while (!this.source.startsWith("*/", this.at)) {
            if (this.at >= this.source.length) {
                return this.fail("L0103", "this comment is never closed", { ...mark, end: mark.start + 2 }, "add `*/`")
            }
            if (this.peek() === "\n") this.newline()
            else this.at++
        }
        this.at += 2
        this.comment(mark)
    }

    private comment(mark: Mark): void {
        this.comments.push({ text: this.source.slice(mark.start, this.at), span: this.span(mark) })
    }

    private newline(): void {
        this.at++
        this.line++
        this.lineStart = this.at
    }

    private peek(ahead = 0): string {
        return this.source[this.at + ahead] ?? ""
    }

    private mark(): Mark {
        return { file: this.file, start: this.at, line: this.line, column: this.at - this.lineStart + 1 }
    }

    private span(mark: Mark): Span {
        return { ...mark, end: this.at }
    }

    private push(kind: TokenKind, text: string, mark: Mark): void {
        this.tokens.push({ kind, text, span: this.span(mark) })
    }

    private fail(code: Diagnostic["code"], message: string, span: Span, fix: string | null = null): void {
        this.diagnostics.push(diagnostic(code, message, span, fix))
    }
}
