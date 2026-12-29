import type { Span } from "../diagnostics/span"

/** What one file says, before names and types are checked. */
export interface Program {
    imports: ImportNode[]
    types: TypeDeclaration[]
    constants: (VariableNode & { exported: boolean })[]
    functions: FunctionNode[]
    tests: { name: string; body: Block; span: Span }[]
}

export interface Name {
    text: string
    span: Span
}

export interface ImportNode {
    names: { name: Name; as: Name }[]
    from: Name
}

export interface TypeDeclaration {
    name: Name
    type: TypeNode
    exported: boolean
}

export type TypeNode =
    | { kind: "name"; name: string; arguments: TypeNode[]; span: Span }
    | { kind: "text"; text: string; span: Span }
    | { kind: "null"; span: Span }
    | { kind: "object"; fields: { name: Name; type: TypeNode }[]; span: Span }
    | { kind: "union"; members: TypeNode[]; span: Span }
    | { kind: "array"; item: TypeNode; span: Span }
    | { kind: "function"; parameters: ParameterNode[]; result: TypeNode; throws: TypeNode | null; span: Span }

/** What a function may do with a parameter: look at it, change it, or keep it. */
export type Mode = "read" | "mut" | "own"

export interface ParameterNode {
    name: Name
    mode: Mode
    type: TypeNode
}

export interface FunctionNode {
    name: Name
    exported: boolean
    parameters: ParameterNode[]
    result: TypeNode
    throws: TypeNode | null
    requires: Expression[]
    ensures: Expression[]
    /** null for `extern` functions. */
    body: Block | null
    /** The C library an `extern` function comes from, when it names one. */
    library: string | null
    span: Span
}

export interface VariableNode {
    kind: "variable"
    changeable: boolean
    name: Name
    type: TypeNode | null
    value: Expression
    span: Span
}

export interface Block {
    kind: "block"
    unsafe: boolean
    statements: Statement[]
    span: Span
}

export interface CaseNode {
    /** Empty for `default`. */
    tests: Expression[]
    body: Block
    span: Span
}

export type Statement =
    | VariableNode
    | Block
    /** `operator` is null for `=`, or `+` for `+=` and so on. */
    | { kind: "assign"; target: Expression; operator: BinaryOperator | null; value: Expression; span: Span }
    | { kind: "expression"; value: Expression; span: Span }
    | { kind: "if"; condition: Expression; then: Block; otherwise: Block | null; span: Span }
    | { kind: "while"; condition: Expression; body: Block; span: Span }
    | { kind: "for"; name: Name; list: Expression; body: Block; span: Span }
    | { kind: "switch"; value: Expression; cases: CaseNode[]; span: Span }
    | { kind: "return"; value: Expression | null; span: Span }
    | { kind: "throw"; value: Expression; span: Span }
    | { kind: "break" | "continue"; span: Span }

export type BinaryOperator =
    | "+" | "-" | "*" | "/" | "%"
    | "&" | "|" | "^" | "<<" | ">>"
    | "===" | "!==" | "<" | ">" | "<=" | ">="
    | "&&" | "||"

export type Expression =
    | { kind: "int"; value: bigint; span: Span }
    | { kind: "float"; value: number; span: Span }
    | { kind: "string"; value: string; span: Span }
    | { kind: "boolean"; value: boolean; span: Span }
    | { kind: "null"; span: Span }
    | { kind: "template"; parts: (string | Expression)[]; span: Span }
    | { kind: "name"; name: string; span: Span }
    | { kind: "member"; object: Expression; name: Name; span: Span }
    | { kind: "index"; list: Expression; index: Expression; span: Span }
    | { kind: "object"; fields: { name: Name; value: Expression }[]; span: Span }
    | { kind: "array"; items: Expression[]; span: Span }
    | { kind: "newMap"; types: TypeNode[]; span: Span }
    | { kind: "unary"; operator: "-" | "!" | "~"; value: Expression; span: Span }
    | { kind: "binary"; operator: BinaryOperator; left: Expression; right: Expression; span: Span }
    | { kind: "call"; callee: Expression; arguments: Expression[]; span: Span }
    /** `mut value` or `own value`. */
    | { kind: "mark"; mode: "mut" | "own"; value: Expression; span: Span }
    | { kind: "try"; value: Expression; span: Span }
    /** `call catch other`, or `call catch (name) { ... }`. */
    | { kind: "catch"; value: Expression; other: Expression | { name: Name; body: Block }; span: Span }
