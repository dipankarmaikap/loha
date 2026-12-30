import type { Span } from "../diagnostics/span"
import type { Mode } from "../syntax/ast"

export interface ObjectType {
    kind: "object"
    id: number
    name: string
    fields: { name: string; type: Type }[]
    span: Span | null
    /** True when an object of this type can contain another one, at any depth. */
    recursive: boolean
    /** True when C code can see it, so its layout must follow C. */
    shared: boolean
}

export interface FunctionType {
    kind: "function"
    parameters: { mode: Mode; type: Type }[]
    result: Type
    /** An object or a union of objects. */
    throws: Type | null
}

/** Types after names are resolved. */
export type Type =
    | { kind: "int"; bits: 8 | 16 | 32 | 64; signed: boolean }
    | { kind: "float"; bits: 32 | 64 }
    | { kind: "boolean" }
    | { kind: "string" }
    | { kind: "void" }
    | { kind: "null" }
    /** One of a fixed set of texts. */
    | { kind: "choice"; texts: string[]; name: string | null }
    | ObjectType
    /** One of several objects, told apart by their `kind` field. */
    | { kind: "union"; members: ObjectType[]; name: string | null }
    | { kind: "nullable"; inner: Type }
    | { kind: "array"; item: Type }
    | { kind: "map"; key: Type; value: Type }
    | FunctionType
    /** Something the operating system keeps for us, such as a network connection. */
    | { kind: "handle"; name: string }
    | { kind: "pointer"; item: Type }
    /** Stands in after an error was reported, so one mistake gives one error. */
    | { kind: "unknown" }

export type UnionType = Type & { kind: "union" }

export const INT: Type = { kind: "int", bits: 64, signed: true }
export const BYTE: Type = { kind: "int", bits: 8, signed: false }
export const FLOAT: Type = { kind: "float", bits: 64 }
export const BOOLEAN: Type = { kind: "boolean" }
export const STRING: Type = { kind: "string" }
export const VOID: Type = { kind: "void" }
export const NULL: Type = { kind: "null" }
export const UNKNOWN: Type = { kind: "unknown" }
export const arrayOf = (item: Type): Type => ({ kind: "array", item })
export const nullable = (inner: Type): Type =>
    inner.kind === "nullable" || inner.kind === "null" || inner.kind === "unknown" ? inner : { kind: "nullable", inner }

/** `int64` and `float64` are other names for `int` and `float`. */
export const namedTypes: ReadonlyMap<string, Type> = new Map<string, Type>([
    ["int", INT],
    ["float", FLOAT],
    ["boolean", BOOLEAN],
    ["string", STRING],
    ["void", VOID],
    ...([8, 16, 32, 64] as const).flatMap((bits): [string, Type][] => [
        [`int${bits}`, { kind: "int", bits, signed: true }],
        [`uint${bits}`, { kind: "int", bits, signed: false }],
    ]),
    ["float32", { kind: "float", bits: 32 }],
    ["float64", FLOAT],
])

export function typeName(type: Type): string {
    const inside = (t: Type) =>
        t.kind === "function" || t.kind === "nullable" || ((t.kind === "union" || t.kind === "choice") && t.name === null) ? `(${typeName(t)})` : typeName(t)
    switch (type.kind) {
        case "int":
            return type.signed ? (type.bits === 64 ? "int" : `int${type.bits}`) : `uint${type.bits}`
        case "float":
            return type.bits === 64 ? "float" : "float32"
        case "choice":
            return type.name ?? type.texts.map((t) => JSON.stringify(t)).join(" | ")
        case "object":
        case "handle":
            return type.name
        case "union":
            return type.name ?? type.members.map((m) => m.name).join(" | ")
        case "nullable":
            return `${type.inner.kind === "function" ? inside(type.inner) : typeName(type.inner)} | null`
        case "array":
            return `${inside(type.item)}[]`
        case "map":
            return `Map<${typeName(type.key)}, ${typeName(type.value)}>`
        case "pointer":
            return `Pointer<${typeName(type.item)}>`
        case "function": {
            const list = type.parameters.map((p, i) => `${"abcdefghijklmnopqrstuvwxyz"[i % 26]}: ${p.mode === "read" ? "" : `${p.mode} `}${typeName(p.type)}`)
            return `(${list.join(", ")}) => ${typeName(type.result)}${type.throws === null ? "" : ` throws ${typeName(type.throws)}`}`
        }
        default:
            return type.kind
    }
}

/**
 * Remembers an answer about a list of parts or texts. A list belongs to one
 * type and never changes, and working it out again for every use of a type with
 * hundreds of parts would take most of the time.
 */
function remembered<K extends object, V>(work: (list: K) => V): (list: K) => V {
    const known = new WeakMap<K, V>()
    return (list) => {
        let value = known.get(list)
        if (value === undefined) known.set(list, (value = work(list)))
        return value
    }
}
const keyOfTexts = remembered((texts: string[]) => `choice(${texts.map((t) => JSON.stringify(t)).toSorted().join()})`)
const keyOfMembers = remembered((members: ObjectType[]) => `union(${members.map((m) => m.id).toSorted((a, b) => a - b).join()})`)

/** Equal for types that are the same. Objects are told apart by their declaration, the rest by their parts. */
export function typeKey(type: Type): string {
    switch (type.kind) {
        case "choice":
            return keyOfTexts(type.texts)
        case "object":
            return `object${type.id}`
        case "union":
            return keyOfMembers(type.members)
        case "nullable":
            return `${typeKey(type.inner)}?`
        case "array":
            return `${typeKey(type.item)}[]`
        case "map":
            return `map(${typeKey(type.key)},${typeKey(type.value)})`
        case "pointer":
            return `pointer(${typeKey(type.item)})`
        case "function":
            return `(${type.parameters.map((p) => `${p.mode} ${typeKey(p.type)}`).join()})=>${typeKey(type.result)}!${type.throws === null ? "" : typeKey(type.throws)}`
        default:
            return typeName(type)
    }
}

export function sameType(a: Type, b: Type): boolean {
    return a.kind === "unknown" || b.kind === "unknown" || typeKey(a) === typeKey(b)
}

export function isNumber(type: Type): boolean {
    return type.kind === "int" || type.kind === "float"
}

/** Values that can be reused freely. Everything else has one owner. */
export function isFree(type: Type): boolean {
    switch (type.kind) {
        case "object":
        case "union":
        case "array":
        case "map":
        case "handle":
            return false
        case "nullable":
            return isFree(type.inner)
        default:
            return true
    }
}

/** Free values that are also copied without any work. */
export function isPlain(type: Type): boolean {
    return type.kind === "nullable" ? isPlain(type.inner) : isFree(type) && type.kind !== "string"
}

/** True when freeing a value of this type could go arbitrarily deep. */
export function isDeep(type: Type): boolean {
    switch (type.kind) {
        case "object":
            return type.recursive
        case "union":
            return type.members.some((m) => m.recursive)
        case "nullable":
            return isDeep(type.inner)
        case "array":
            return isDeep(type.item)
        case "map":
            return isDeep(type.value)
        default:
            return false
    }
}

const cannotCopy = new WeakMap<ObjectType, Type | null>()

/** A type inside `type` that cannot be copied, or null. Only for types that are complete. */
export function notCloneable(type: Type): Type | null {
    const seen = new Set<ObjectType>()
    const found = findHandle(type, seen)
    // Nothing was found anywhere, so also not from any object on the way.
    if (found === null) for (const object of seen) cannotCopy.set(object, null)
    return found
}

function findHandle(type: Type, seen: Set<ObjectType>): Type | null {
    switch (type.kind) {
        case "handle":
            return type
        case "object": {
            const known = cannotCopy.get(type)
            if (known !== undefined) return known
            if (seen.has(type)) return null
            seen.add(type)
            const found = first(type.fields.map((f) => f.type), seen)
            if (found !== null) cannotCopy.set(type, found)
            return found
        }
        case "union":
            return first(type.members, seen)
        case "nullable":
            return findHandle(type.inner, seen)
        case "array":
            return findHandle(type.item, seen)
        case "map":
            return findHandle(type.value, seen)
        default:
            return null
    }
}

function first(types: Type[], seen: Set<ObjectType>): Type | null {
    for (const t of types) {
        const found = findHandle(t, seen)
        if (found !== null) return found
    }
    return null
}

/** The type of `value.kind` for a union. */
export function kindsOf(union: UnionType): Type & { kind: "choice" } {
    return kindsOfMembers(union.members)
}
const kindsOfMembers = remembered((members: ObjectType[]): Type & { kind: "choice" } => ({ kind: "choice", texts: members.map(kindOf), name: null }))

/** The place of each text of a choice in the Rust code, which does not depend on how it was written. */
export const placesOf = remembered((texts: string[]) => new Map(texts.toSorted().map((t, i) => [t, i])))

/** The fixed text in an object's `kind` field, or "" when it has none. */
export function kindOf(object: ObjectType): string {
    const type = object.fields.find((f) => f.name === "kind")?.type
    return type?.kind === "choice" && type.texts.length === 1 ? type.texts[0]! : ""
}

export function intRange(type: Type & { kind: "int" }): { min: bigint; max: bigint } {
    const bits = BigInt(type.bits)
    return type.signed
        ? { min: -(1n << (bits - 1n)), max: (1n << (bits - 1n)) - 1n }
        : { min: 0n, max: (1n << bits) - 1n }
}
