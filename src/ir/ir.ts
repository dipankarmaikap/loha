/**
 * Loha's middle format: the checked program, with every type known and every
 * implicit step spelled out. It knows nothing about TypeScript syntax or Rust,
 * so another output can be added without touching the checker.
 */
import type { Span } from "../diagnostics/span"
import type { BinaryOperator, Mode } from "../syntax/ast"
import type { ObjectType, Type } from "./types"

export interface IrProgram {
    constants: { id: string; value: IrLiteral }[]
    functions: IrFunction[]
    externs: IrExtern[]
    tests: { name: string; body: IrStatement[] }[]
    usesUnsafe: boolean
}

/**
 * How a variable holds its value. An `owner` has the value itself, a `view`
 * looks at something that belongs elsewhere, and a `loan` may also change it.
 */
export type Storage = "owner" | "view" | "loan"

export interface Local {
    id: number
    name: string
    type: Type
    storage: Storage
    span: Span
}

export interface IrFunction {
    id: string
    name: string
    parameters: { local: Local; mode: Mode }[]
    result: Type
    throws: Type | null
    requires: IrPromise[]
    ensures: IrPromise[]
    /** `result` inside `ensures`. */
    resultLocal: Local | null
    body: IrStatement[]
    /** Whole numbers written in the function. Good values to test with. */
    numbers: bigint[]
    span: Span
}

export interface IrPromise {
    condition: IrExpression
    text: string
}

export interface IrExtern {
    name: string
    library: string | null
    parameters: Type[]
    result: Type
}

/** A loop or `switch` that `break` can leave. */
export interface Label {
    id: number
    loop: boolean
    broken: boolean
}

export type IrStatement =
    | { kind: "let"; local: Local; value: IrExpression }
    | { kind: "set"; place: IrExpression; value: IrExpression; span: Span }
    /** `place += value` for numbers. The place is worked out once. */
    | { kind: "update"; place: IrExpression; operator: BinaryOperator; value: IrExpression; span: Span }
    /** `place += value` for text. Kept apart because it can reuse memory. */
    /** `shares` when the value may look at the text that changes. Set by the ownership check. */
    | { kind: "append"; place: IrExpression; value: IrExpression; shares: boolean; span: Span }
    | { kind: "do"; value: IrExpression }
    | { kind: "block"; body: IrStatement[]; unsafe: boolean }
    | { kind: "if"; condition: IrExpression; then: IrStatement[]; otherwise: IrStatement[] }
    | { kind: "while"; condition: IrExpression; body: IrStatement[]; label: Label }
    | { kind: "range"; local: Local; from: IrExpression; to: IrExpression; body: IrStatement[]; label: Label }
    | { kind: "each"; local: Local; list: IrExpression; body: IrStatement[]; label: Label }
    | { kind: "switch"; value: IrExpression; cases: { tests: IrLiteral[]; body: IrStatement[] }[]; otherwise: IrStatement[] | null; label: Label }
    | { kind: "return"; value: IrExpression | null }
    | { kind: "throw"; value: IrExpression }
    | { kind: "assert"; condition: IrExpression; text: string; span: Span }
    | { kind: "break"; label: Label }
    | { kind: "continue"; label: Label }

export type IrLiteral =
    | { kind: "int"; value: bigint; type: Type; span: Span }
    | { kind: "float"; value: number; type: Type; span: Span }
    | { kind: "boolean"; value: boolean; type: Type; span: Span }
    /** The type is `string` or a choice. */
    | { kind: "string"; value: string; type: Type; span: Span }

interface Base {
    type: Type
    span: Span
}

/** Somewhere a value lives. Always wrapped in a `use` that says what happens to it. */
export type IrPlace =
    | ({ kind: "local"; local: Local } & Base)
    | ({ kind: "constant"; id: string } & Base)
    | ({ kind: "field"; of: IrExpression; name: string } & Base)
    | ({ kind: "index"; of: IrExpression; index: IrExpression } & Base)
    /** What a Map has for a key. The type is nullable. */
    | ({ kind: "lookup"; of: IrExpression; key: IrExpression } & Base)
    /** A nullable value that was checked and is not null. */
    | ({ kind: "open"; of: IrExpression } & Base)
    /** A union value that was checked and is this member. */
    | ({ kind: "member"; of: IrExpression; member: ObjectType } & Base)

export type IrExpression =
    | IrLiteral
    | IrPlace
    /**
     * copy: a second, equal value (only for free types). view: look at it.
     * change: may change it. move: take it, so its variable cannot be used again.
     */
    | ({ kind: "use"; how: "copy" | "view" | "change" | "move"; place: IrExpression } & Base)
    | ({ kind: "null" } & Base)
    | ({ kind: "object"; fields: { name: string; value: IrExpression }[] } & Base)
    | ({ kind: "array"; items: IrExpression[] } & Base)
    | ({ kind: "newMap" } & Base)
    | ({ kind: "unary"; operator: "-" | "!" | "~"; value: IrExpression } & Base)
    /** Both sides have the same type. */
    | ({ kind: "binary"; operator: BinaryOperator; left: IrExpression; right: IrExpression } & Base)
    | ({ kind: "text"; parts: (string | IrExpression)[] } & Base)
    | ({ kind: "convert"; value: IrExpression } & Base)
    /** Any T as `T | null`. `view` when the value is only looked at. */
    | ({ kind: "some"; value: IrExpression; view: boolean } & Base)
    /** An object or a smaller union as a larger union. */
    | ({ kind: "widen"; value: IrExpression } & Base)
    | ({ kind: "isNull"; of: IrExpression } & Base)
    /** The `kind` of a union value. */
    | ({ kind: "tag"; of: IrExpression } & Base)
    | ({ kind: "clone"; value: IrExpression } & Base)
    /** A function in this program, or one held by a variable. */
    | ({ kind: "call"; callee: string | IrExpression; arguments: IrExpression[]; throws: Type | null } & Base)
    | ({ kind: "extern"; name: string; arguments: IrExpression[] } & Base)
    | ({ kind: "builtin"; name: string; arguments: IrExpression[]; throws: Type | null } & Base)
    | ({ kind: "function"; id: string } & Base)
    /** Passes the error on. `throws` is what the surrounding function throws. */
    | ({ kind: "try"; value: IrExpression; throws: Type } & Base)
    | ({ kind: "catch"; value: IrExpression; other: IrExpression | { local: Local; body: IrStatement[] } } & Base)
    /** Only present when there are errors, so it never reaches a backend. */
    | ({ kind: "invalid" } & Base)

export function isPlace(e: IrExpression): e is IrPlace {
    return ["local", "constant", "field", "index", "lookup", "open", "member"].includes(e.kind)
}

/** The variable a place is part of, or null when it is part of a value that has no name. */
export function rootOf(e: IrExpression): (IrExpression & { kind: "local" | "constant" }) | null {
    let at = e
    while (true) {
        if (at.kind === "local" || at.kind === "constant") return at
        if (!isPlace(at)) return null
        at = at.of
    }
}

/** False when control always leaves: by returning, throwing, or `break` and `continue`. */
export function reachesEnd(body: IrStatement[]): boolean {
    return body.every((s) => {
        switch (s.kind) {
            case "return":
            case "throw":
            case "break":
            case "continue":
                return false
            case "block":
                return reachesEnd(s.body)
            case "if":
                return reachesEnd(s.then) || reachesEnd(s.otherwise)
            case "while":
                return !(s.condition.kind === "boolean" && s.condition.value) || s.label.broken
            case "switch":
                return s.label.broken || s.cases.some((c) => reachesEnd(c.body)) || (s.otherwise !== null && reachesEnd(s.otherwise))
            case "do":
                return !(s.value.kind === "builtin" && s.value.name === "exit")
            default:
                return true
        }
    })
}

/** The parts of `a + b + c` when that is text. They are joined in one step, however the brackets are placed. */
export function joined(e: IrExpression): IrExpression[] {
    return e.kind === "binary" && e.operator === "+" && e.type.kind === "string" ? [...joined(e.left), ...joined(e.right)] : [e]
}
