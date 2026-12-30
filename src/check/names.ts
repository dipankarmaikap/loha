/** Names a file declares or imports, and turning written types into real ones. */
import type { Diagnostic } from "../diagnostics/diagnostic"
import { diagnostic } from "../diagnostics/diagnostic"
import type { Span } from "../diagnostics/span"
import type { IrLiteral } from "../ir/ir"
import {
    arrayOf, kindOf, namedTypes, nullable, typeKey, typeName, UNKNOWN,
    type FunctionType, type ObjectType, type Type, type UnionType,
} from "../ir/types"
import type { FunctionNode, Name, Program, TypeDeclaration, TypeNode, VariableNode } from "../syntax/ast"
import { builtInTypes, FIRST_FREE_ID, functions as builtInFunctions, specialFunctions } from "./builtins"
import { closest } from "./suggest"

/** One source file with its imports resolved to other files. */
export interface Module {
    path: string
    source: string
    program: Program
    /** For each import in the program, the file it means, or null when it was not found. */
    imports: (string | null)[]
}

interface Declared {
    exported: boolean
    span: Span
    file: FileNames
}
export type TypeEntry = Declared & { kind: "type"; node: TypeDeclaration; type: Type | "working" | null }
export type FunctionEntry = Declared & { kind: "function"; node: FunctionNode; id: string; type: FunctionType }
export type ConstantEntry = Declared & {
    kind: "constant"
    node: VariableNode
    id: string
    type: Type
    value: IrLiteral | null
    state: "new" | "working" | "done"
}
export type Entry = TypeEntry | FunctionEntry | ConstantEntry

export interface FileNames {
    index: number
    module: Module
    names: Map<string, Entry>
}

/** Names that always mean the same thing. Other built-in functions give way to a declaration with their name. */
const fixed = new Set([...namedTypes.keys(), ...builtInTypes.keys(), "Map", "Math", "Pointer", "print", "range", "assert"])
export const reserved: ReadonlySet<string> = new Set([...fixed, ...builtInFunctions.keys(), ...specialFunctions])

export type Report = (code: Diagnostic["code"], message: string, span: Span, fix?: string | null, related?: Diagnostic["related"]) => void

export class Names {
    readonly diagnostics: Diagnostic[] = []
    readonly files: FileNames[]
    private nextId = FIRST_FREE_ID
    private readonly objects: ObjectType[] = []
    /** Fields are read last, so that types can mention each other in any order. */
    private readonly unfinished: (() => void)[] = []

    readonly report: Report = (code, message, span, fix = null, related = []) => {
        this.diagnostics.push(diagnostic(code, message, span, fix, related))
    }

    constructor(modules: Module[]) {
        this.files = modules.map((module, index) => ({ index, module, names: new Map() }))
        for (const file of this.files) this.declareAll(file)
        for (const file of this.files) this.importAll(file)
        for (const file of this.files) {
            for (const node of file.module.program.types) {
                const entry: Entry | undefined = file.names.get(node.name.text)
                if (entry?.kind === "type" && entry.node === node) this.typeOf(entry)
            }
        }
        this.finish()
        for (const file of this.files) {
            for (const entry of file.names.values()) if (entry.kind === "function" && entry.file === file) entry.type = this.signature(entry.node, file)
        }
        this.finish()
        this.findRecursion()
    }

    private declareAll(file: FileNames): void {
        const { program } = file.module
        const add = (name: Name, make: (shared: Declared) => Entry, exported: boolean) => {
            if (this.isFree(name, file.names.get(name.text)?.span)) file.names.set(name.text, make({ exported, span: name.span, file }))
        }
        for (const node of program.types) add(node.name, (d) => ({ ...d, kind: "type", node, type: null }), node.exported)
        for (const node of program.functions) {
            const type: FunctionType = { kind: "function", parameters: [], result: UNKNOWN, throws: null }
            add(node.name, (d) => ({ ...d, kind: "function", node, id: `${file.index}_${node.name.text}`, type }), node.exported)
        }
        for (const node of program.constants) {
            const id = `${file.index}_${node.name.text}`
            add(node.name, (d) => ({ ...d, kind: "constant", node, id, type: UNKNOWN, value: null, state: "new" }), node.exported)
        }
    }

    private importAll(file: FileNames): void {
        file.module.program.imports.forEach((node, i) => {
            const from = this.files.find((f) => f.module.path === file.module.imports[i])
            if (from === undefined) return
            for (const { name, as } of node.names) {
                const entry: Entry | undefined = from.names.get(name.text)
                if (entry === undefined || entry.file !== from) {
                    const near = closest(name.text, [...from.names].filter(([, e]) => e.exported).map(([n]) => n))
                    this.report("L0502", `\`${node.from.text}\` has nothing named \`${name.text}\``, name.span, near && `did you mean \`${near}\`?`)
                } else if (!entry.exported) {
                    this.report("L0502", `\`${name.text}\` is not exported`, name.span, "write `export` in front of it", [{ span: entry.span, label: "declared here" }])
                } else if (this.isFree(as, file.names.get(as.text)?.span)) {
                    file.names.set(as.text, entry)
                }
            }
        })
    }

    isFree(name: Name, taken: Span | undefined): boolean {
        if (fixed.has(name.text)) {
            this.report("L0402", `\`${name.text}\` is built into Loha`, name.span, "choose another name")
            return false
        }
        if (taken !== undefined) {
            this.report("L0402", `\`${name.text}\` is already declared`, name.span, "choose another name", [{ span: taken, label: "declared here" }])
            return false
        }
        return true
    }

    signature(node: FunctionNode, file: FileNames): FunctionType {
        return {
            kind: "function",
            parameters: node.parameters.map((p) => ({ mode: p.mode, type: this.resolve(p.type, file, "a parameter") })),
            result: this.resolve(node.result, file),
            throws: node.throws === null ? null : this.errorType(node.throws, file),
        }
    }

    private errorType(node: TypeNode, file: FileNames): Type {
        const type = this.resolve(node, file, "an error")
        this.finish()
        if (type.kind === "union" || type.kind === "unknown" || (type.kind === "object" && kindOf(type) !== "")) return type
        this.report("L0705", `\`${typeName(type)}\` cannot be thrown`, node.span, 'an error is an object type with a fixed `kind`, such as `{ kind: "missing"; name: string }`')
        return UNKNOWN
    }

    private typeOf(entry: TypeEntry): Type {
        if (entry.type === "working") {
            this.report("L0422", `\`${entry.node.name.text}\` is defined as itself`, entry.span)
            entry.type = UNKNOWN
        }
        if (entry.type !== null) return entry.type
        entry.type = "working"
        const { name, type: node } = entry.node
        const type = node.kind === "object" ? this.object(node, name.text, name.span, entry.file) : this.resolve(node, entry.file, "a type", name.text)
        const named = (type.kind === "union" || type.kind === "choice") && type.name === null ? { ...type, name: name.text } : type
        entry.type = named
        return named
    }

    private object(node: TypeNode & { kind: "object" }, name: string, span: Span, file: FileNames): ObjectType {
        const object: ObjectType = { kind: "object", id: this.nextId++, name, fields: [], span, recursive: false, shared: false }
        this.objects.push(object)
        const read = () => {
            for (const f of node.fields) {
                if (object.fields.some((o) => o.name === f.name.text)) {
                    this.report("L0402", `field \`${f.name.text}\` is already declared`, f.name.span, "choose another name")
                } else if (f.name.text === "kind" && f.type.kind === "text") {
                    object.fields.push({ name: "kind", type: { kind: "choice", texts: [f.type.text], name: null } })
                } else {
                    object.fields.push({ name: f.name.text, type: this.resolve(f.type, file, "a field") })
                }
            }
        }
        // `kind` decides how unions work, so it has to be known straight away.
        const kind = node.fields.find((f) => f.name.text === "kind")
        if (kind?.type.kind === "text") {
            object.fields.push({ name: "kind", type: { kind: "choice", texts: [kind.type.text], name: null } })
            this.unfinished.push(() => {
                object.fields.length = 0
                read()
            })
        } else this.unfinished.push(read)
        return object
    }

    private finish(): void {
        while (this.unfinished.length > 0) this.unfinished.shift()!()
    }

    /** `use` names what the type is for, when `void` is not allowed there. */
    resolve(node: TypeNode, file: FileNames, use: string | null = null, name: string | null = null): Type {
        switch (node.kind) {
            case "null":
                this.report("L0416", "`null` alone is not a type", node.span, "write `type | null`")
                return UNKNOWN
            case "text":
                return { kind: "choice", texts: [node.text], name: null }
            case "object":
                if (name !== null) return this.object(node, name, node.span, file)
                this.report("L0421", "an object type needs a name", node.span, "declare it with `type Name = { ... };` and use the name here")
                return UNKNOWN
            case "array":
                return arrayOf(this.resolve(node.item, file, "an array item"))
            case "function":
                return this.signature({ ...node, requires: [], ensures: [], body: null, library: null, exported: false, name: { text: "", span: node.span } }, file)
            case "union":
                return this.union(node, file, name)
            case "name":
                return this.named(node, file, use)
        }
    }

    private union(node: TypeNode & { kind: "union" }, file: FileNames, name: string | null): Type {
        const texts: string[] = []
        const members: ObjectType[] = []
        const others: { type: Type; node: TypeNode }[] = []
        let hasNull = false
        for (const m of node.members) {
            if (m.kind === "null") {
                hasNull = true
                continue
            }
            const kind = m.kind === "object" ? m.fields.find((f) => f.name.text === "kind")?.type : undefined
            const label = kind?.kind === "text" ? `${name ?? "object"} "${kind.text}"` : name
            let type = this.resolve(m, file, "part of a union", label)
            if (type.kind === "nullable") {
                hasNull = true
                type = type.inner
            }
            if (type.kind === "choice") texts.push(...type.texts.filter((t) => !texts.includes(t)))
            else if (type.kind === "object") members.push(type)
            else if (type.kind === "union") members.push(...type.members)
            else others.push({ type, node: m })
        }
        const kinds = (texts.length > 0 ? 1 : 0) + (members.length > 0 ? 1 : 0) + others.length
        let type: Type = UNKNOWN
        if (others.some((o) => o.type.kind === "unknown")) return UNKNOWN
        if (kinds !== 1) {
            this.report("L0416", "these types cannot be combined", node.span, "a union is one type with `null`, objects with a `kind`, or a choice of texts")
            return UNKNOWN
        }
        if (others.length === 1) type = others[0]!.type
        else if (texts.length > 0) type = { kind: "choice", texts, name: null }
        else if (members.length === 1) type = members[0]!
        else type = this.objectUnion(members, node.span)
        return hasNull ? nullable(type) : type
    }

    private objectUnion(all: ObjectType[], span: Span): Type {
        const members = [...new Set(all)]
        const seen = new Map<string, ObjectType>()
        for (const m of members) {
            const kind = kindOf(m)
            const other = seen.get(kind)
            if (kind === "") {
                this.report("L0416", `\`${m.name}\` has no \`kind\`, so it cannot be told apart`, span, 'add a field such as `kind: "circle"` to each object type')
                return UNKNOWN
            }
            if (other !== undefined) {
                this.report("L0416", `two parts of this union have the kind "${kind}"`, span, "give each one a different `kind`")
                return UNKNOWN
            }
            seen.set(kind, m)
        }
        return { kind: "union", members, name: null } satisfies UnionType
    }

    private named(node: TypeNode & { kind: "name" }, file: FileNames, use: string | null): Type {
        const { name, span } = node
        const wanted = name === "Map" ? 2 : name === "Pointer" || name === "Array" ? 1 : 0
        if (node.arguments.length !== wanted) {
            if (wanted > 0) {
                const fix = name === "Map" ? "write `Map<string, int>`" : name === "Array" ? "write `int[]`" : "write `Pointer<uint8>`"
                this.report("L0414", `\`${name}\` needs to know what it contains`, span, fix)
            } else {
                this.report("L0414", `\`${name}\` does not take types in \`<>\``, span)
            }
            return UNKNOWN
        }
        if (name === "Array") {
            this.report("L0206", "`Array<...>` is not in Loha", span, "write `int[]`")
            return UNKNOWN
        }
        if (name === "Map") {
            const [key, value] = [this.resolve(node.arguments[0]!, file, "a key"), this.resolve(node.arguments[1]!, file, "a value")]
            if (!["string", "int", "choice", "boolean", "unknown"].includes(key.kind)) {
                this.report("L0414", `\`${typeName(key)}\` cannot be the key of a \`Map\``, node.arguments[0]!.span, "use `string`, a whole number, or a choice of texts")
                return UNKNOWN
            }
            if (value.kind === "nullable") {
                this.report("L0414", "the values of a `Map` cannot be `null`", node.arguments[1]!.span, "leave the key out instead")
                return UNKNOWN
            }
            return { kind: "map", key, value }
        }
        if (name === "Pointer") return { kind: "pointer", item: this.resolve(node.arguments[0]!, file) }

        const entry = file.names.get(name)
        if (entry?.kind === "type") return this.typeOf(entry)
        const type = namedTypes.get(name) ?? builtInTypes.get(name)
        if (type !== undefined) {
            if (type.kind === "void" && use !== null) {
                this.report("L0403", `${use} cannot be \`void\``, span, "`void` is only for functions that return nothing")
                return UNKNOWN
            }
            return type
        }
        if (entry !== undefined) {
            this.report("L0414", `\`${name}\` is a ${entry.kind}, not a type`, span, null, [{ span: entry.span, label: "declared here" }])
        } else if (name === "number") {
            this.report("L0201", "`number` is not in Loha", span, "use `int` for whole numbers or `float` for decimals")
        } else if (["any", "unknown", "never", "object", "symbol"].includes(name)) {
            this.report("L0206", `\`${name}\` is not in Loha`, span, "use the exact type")
        } else if (name === "bigint") {
            this.report("L0206", "`bigint` is not in Loha", span, "use `int`, which has 64 bits")
        } else {
            const types = [...file.names].filter(([, e]) => e.kind === "type").map(([n]) => n)
            const near = name === "bool" ? "boolean" : closest(name, [...types, ...namedTypes.keys(), ...builtInTypes.keys()])
            this.report("L0414", `there is no type \`${name}\``, span, near && `did you mean \`${near}\`?`)
        }
        return UNKNOWN
    }

    private findRecursion(): void {
        for (const object of inCircles(this.objects, false)) object.recursive = true
        const endless = inCircles(this.objects, true)
        for (const object of this.objects) {
            if (endless.has(object)) {
                this.report("L0422", `\`${object.name}\` contains itself, so it would never end`, object.span!, `use \`${object.name} | null\` or \`${object.name}[]\` for the field`)
            }
        }
        const share = (type: Type, inPointer: boolean, seen: Set<string>): void => {
            const key = `${typeKey(type)}${inPointer}`
            if (seen.has(key)) return
            seen.add(key)
            if (type.kind === "object") {
                if (inPointer) type.shared = true
                for (const f of type.fields) share(f.type, inPointer, seen)
            } else if (type.kind === "pointer") share(type.item, true, seen)
            else if (type.kind === "array") share(type.item, inPointer, seen)
        }
        const seen = new Set<string>()
        for (const file of this.files) {
            for (const e of file.names.values()) {
                if (e.kind === "function") for (const t of [...e.type.parameters.map((p) => p.type), e.type.result]) share(t, false, seen)
            }
        }
        for (const o of this.objects) share(o, false, seen)
    }
}

/** The objects that a type holds. `directly` ignores everything that can end, such as `null` or an array. */
function objectsIn(type: Type, directly: boolean): ObjectType[] {
    switch (type.kind) {
        case "object":
            return [type]
        case "union":
            return directly ? [] : type.members
        case "nullable":
            return directly ? [] : objectsIn(type.inner, directly)
        case "array":
            return directly ? [] : objectsIn(type.item, directly)
        case "map":
            return directly ? [] : objectsIn(type.value, directly)
        default:
            return []
    }
}

/**
 * The objects that lead back to themselves. Goes through every type once, with
 * the method of Tarjan: `low` is the earliest open object that can be reached,
 * and objects with the same one form a circle. Without calls inside each
 * other, because a chain of types can be long.
 */
function inCircles(objects: ObjectType[], directly: boolean): Set<ObjectType> {
    const found = new Set<ObjectType>()
    const low = new Map<ObjectType, number>()
    const order = new Map<ObjectType, number>()
    const open: ObjectType[] = []
    const isOpen = new Set<ObjectType>()
    for (const start of objects) {
        const path: { object: ObjectType; next: ObjectType[]; at: number }[] = []
        const enter = (object: ObjectType) => {
            order.set(object, order.size)
            low.set(object, order.get(object)!)
            open.push(object)
            isOpen.add(object)
            path.push({ object, next: object.fields.flatMap((f) => objectsIn(f.type, directly)), at: 0 })
        }
        if (!order.has(start)) enter(start)
        while (path.length > 0) {
            const step = path.at(-1)!
            const { object } = step
            const to = step.next[step.at++]
            if (to !== undefined) {
                if (to === object) found.add(object)
                if (!order.has(to)) enter(to)
                else if (isOpen.has(to)) low.set(object, Math.min(low.get(object)!, order.get(to)!))
                continue
            }
            path.pop()
            if (path.length > 0) {
                const before = path.at(-1)!.object
                low.set(before, Math.min(low.get(before)!, low.get(object)!))
            }
            if (low.get(object) !== order.get(object)) continue
            const circle = open.splice(open.lastIndexOf(object))
            for (const o of circle) {
                isOpen.delete(o)
                if (circle.length > 1) found.add(o)
            }
        }
    }
    return found
}
