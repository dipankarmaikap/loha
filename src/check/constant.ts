import type { IrExpression, IrLiteral } from "../ir/ir"
import { intRange, type Type } from "../ir/types"

type Result = IrLiteral | "not constant" | "does not fit"

/** The value of an expression that is known while compiling, or why there is none. */
export function evaluate(e: IrExpression, constantOf: (id: string) => IrLiteral | null): Result {
    const known = (x: IrExpression) => evaluate(x, constantOf)
    switch (e.kind) {
        case "float":
            return decimal(e, e.value)
        case "int":
        case "boolean":
        case "string":
            return e
        case "constant":
            return constantOf(e.id) ?? "not constant"
        case "use":
            return known(e.place)
        case "text": {
            let value = ""
            for (const part of e.parts) {
                const v = typeof part === "string" ? part : known(part)
                if (v === "not constant" || v === "does not fit") return v
                // The shortest way to write a `float32` is only known while running.
                if (typeof v !== "string" && v.kind === "float" && v.type.kind === "float" && v.type.bits === 32) return "not constant"
                value += typeof v === "string" ? v : String(v.value)
            }
            return { kind: "string", value, type: e.type, span: e.span }
        }
        case "convert": {
            const v = known(e.value)
            if (typeof v === "string") return v
            if (v.kind === "string") return { ...v, type: e.type }
            if (v.kind === "boolean") return "not constant"
            if (e.type.kind === "float") return decimal({ kind: "float", value: 0, type: e.type, span: e.span }, Number(v.value))
            if (v.kind === "int") return whole(e.type, v.value, e)
            return Number.isFinite(v.value) ? whole(e.type, BigInt(Math.trunc(v.value)), e) : "does not fit"
        }
        case "unary": {
            const v = known(e.value)
            if (typeof v === "string") return v
            if (v.kind === "boolean") return { ...v, value: !v.value }
            if (v.kind === "float") return { ...v, value: -v.value }
            if (v.kind !== "int" || v.type.kind !== "int") return "not constant"
            // `~` on an unsigned number flips only the bits it has.
            return e.operator === "-" ? whole(v.type, -v.value, e) : whole(v.type, v.type.signed ? ~v.value : BigInt.asUintN(v.type.bits, ~v.value), e)
        }
        case "binary":
            return binary(e, known(e.left), known(e.right))
        default:
            return "not constant"
    }
}

function binary(e: IrExpression & { kind: "binary" }, a: Result, b: Result): Result {
    if (typeof a === "string") return a
    if (typeof b === "string") return b
    const truth = (value: boolean): IrLiteral => ({ kind: "boolean", value, type: e.type, span: e.span })
    const order = compare(a, b)
    switch (e.operator) {
        case "===": return truth(order === 0)
        case "!==": return truth(order !== 0)
        case "<": return truth(order === -1)
        case ">": return truth(order === 1)
        case "<=": return truth(order === -1 || order === 0)
        case ">=": return truth(order === 1 || order === 0)
        case "&&": return truth(a.value === true && b.value === true)
        case "||": return truth(a.value === true || b.value === true)
    }
    if (a.kind === "int" && b.kind === "int" && a.type.kind === "int") {
        const { type } = a
        const [x, y] = [a.value, b.value]
        switch (e.operator) {
            case "+": return whole(type, x + y, e)
            case "-": return whole(type, x - y, e)
            case "*": return whole(type, x * y, e)
            case "/": return y === 0n ? "does not fit" : whole(type, x / y, e)
            case "%": return y === 0n ? "does not fit" : whole(type, x % y, e)
            case "&": return whole(type, x & y, e)
            case "|": return whole(type, x | y, e)
            case "^": return whole(type, x ^ y, e)
            case "<<":
            case ">>":
                if (y < 0n || y >= BigInt(type.bits)) return "does not fit"
                if (e.operator === ">>") return whole(type, x >> y, e)
                // Bits that are pushed out are gone, as they are while running.
                return whole(type, type.signed ? BigInt.asIntN(type.bits, x << y) : BigInt.asUintN(type.bits, x << y), e)
        }
    }
    if (a.kind === "float" && b.kind === "float") {
        const [x, y] = [a.value, b.value]
        const value = { "+": x + y, "-": x - y, "*": x * y, "/": x / y, "%": x % y }[e.operator as string]
        return value === undefined ? "not constant" : decimal({ ...a, span: e.span }, value)
    }
    if (a.kind === "string" && b.kind === "string" && e.operator === "+") return { ...a, value: a.value + b.value, span: e.span }
    return "not constant"
}

/** -1, 0 or 1, or null when the values have no order, as with `NaN`. */
function compare(a: IrLiteral, b: IrLiteral): -1 | 0 | 1 | null {
    if (a.kind === "string" && b.kind === "string") {
        // Text is compared by its characters. JavaScript compares halves of rare ones.
        const [x, y] = [[...a.value], [...b.value]]
        for (let i = 0; i < Math.min(x.length, y.length); i++) {
            const [p, q] = [x[i]!.codePointAt(0)!, y[i]!.codePointAt(0)!]
            if (p !== q) return p < q ? -1 : 1
        }
        return x.length === y.length ? 0 : x.length < y.length ? -1 : 1
    }
    return a.value === b.value ? 0 : a.value < b.value ? -1 : a.value > b.value ? 1 : null
}

function whole(type: Type, value: bigint, { span }: IrExpression): Result {
    if (type.kind !== "int") return "does not fit"
    const { min, max } = intRange(type)
    return value >= min && value <= max ? { kind: "int", value, type, span } : "does not fit"
}

function decimal(like: IrLiteral & { kind: "float" }, value: number): Result {
    const stored = like.type.kind === "float" && like.type.bits === 32 ? Math.fround(value) : value
    return Number.isFinite(stored) ? { ...like, value: stored } : "does not fit"
}
