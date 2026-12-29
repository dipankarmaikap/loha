import type { Span } from "../diagnostics/span"

export type TokenKind =
    | "name"
    | "keyword"
    | "int"
    | "float"
    | "string"
    | "symbol"
    /** A backtick text is: templateStart, then templateText or `${` tokens `}`, then templateEnd. */
    | "templateStart"
    | "templateText"
    | "holeStart"
    | "holeEnd"
    | "templateEnd"
    | "end"

export interface Token {
    kind: TokenKind
    /** The source text, except for strings, where escapes are already replaced. */
    text: string
    span: Span
}

export interface Comment {
    /** With its `//` or `/*`. */
    text: string
    span: Span
}

/** Words that can never be names. Some exist only to give a helpful error. */
export const keywords = new Set([
    "let", "const", "function", "return", "if", "else", "while", "for", "in", "break", "continue",
    "true", "false", "null", "type", "switch", "case", "default", "import", "export", "try", "catch",
    "throw", "extern", "unsafe",
    // TypeScript only
    "var", "do", "class", "enum", "interface", "namespace", "new", "this", "super", "async", "await",
    "yield", "typeof", "instanceof", "delete", "undefined", "finally", "with", "debugger", "eval",
])

/** Longest first, so that `===` is not read as `==` and `=`. */
export const symbols = [
    ">>>=", "...", "===", "!==", "<<=", ">>=", ">>>", "**=", "&&=", "||=", "??=",
    "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "**", "<<", ">>",
    "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=",
    "+", "-", "*", "/", "%", "=", "<", ">", "!", "&", "|", "^", "~", "?",
    "(", ")", "{", "}", "[", "]", ":", ",", ".", ";",
]
