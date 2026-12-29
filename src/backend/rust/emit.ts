/** Turns the middle format into one Rust source file. */
import type { Span } from "../../diagnostics/span"
import { isPlace, rootOf, type IrExpression, type IrFunction, type IrLiteral, type IrProgram, type IrStatement, type Local } from "../../ir/ir"
import {
    isDeep, isFree, isPlain, kindOf, kindsOf, notCloneable, typeKey, typeName,
    type ObjectType, type Type, type UnionType,
} from "../../ir/types"
import type { Mode } from "../../syntax/ast"
import { runtime } from "./runtime"

export interface RustOptions {
    /** Stop when a whole number grows too big or a promise is broken. */
    checked: boolean
    /** Make a program that runs the tests instead of `main`. */
    test?: boolean
}

export function emitRust(program: IrProgram, options: RustOptions): string {
    return new Emitter(program, options).program()
}

/** Built-in functions that can stop the program, so they are told where they are called. */
const needsPlace = new Set(["string_at", "string_slice", "string_repeat", "array_insert", "array_remove", "array_slice", "filled", "swap", "math_abs_int", "string_padStart", "string_padEnd", "exit"])
/** Built-in functions whose last value can be left out, with their full number of values. */
const optionalLast: Record<string, number> = { string_slice: 3, string_indexOf: 3, string_padStart: 3, string_padEnd: 3, array_slice: 3 }
/** Calls that reach outside the program. Generated inputs must never get to these. */
const outside = new Set([
    "readFile", "readBytes", "writeFile", "writeBytes", "appendFile", "deleteFile", "listFolder", "isFile", "isFolder", "readLine",
    "exit", "sleep", "listen", "accept", "connect", "receive", "send", "sendBytes", "setTimeLimit", "watch", "watchServer", "waitReady",
    "renameFile", "replaceFile", "makeFolder", "deleteFolder", "runProgram", "environment",
])

/*
 * Names get a prefix (v_, f_, C_ and so on) so they can never clash with Rust
 * words, with the code in runtime.ts, or with each other.
 *
 * A borrowed `T | null` is always `Option<&T>`, whatever the owned one looks
 * like, so a plain object can be passed where a nullable one is expected.
 */
class Emitter {
    private readonly types = new Map<string, string>()
    private readonly declarations: string[] = []
    private throws: Type | null = null
    private temporary = 0

    private readonly callbacks = new Set<string>()
    private recursive = new Set<string>()

    constructor(
        private readonly ir: IrProgram,
        private readonly options: RustOptions,
    ) {}

    program(): string {
        const { ir } = this
        this.recursive = this.findRecursive()
        const test = this.options.test ?? false
        const code = [
            ...ir.constants.map((c) => `const C_${c.id}: ${this.type(c.value.type)} = ${this.literal(c.value)};`),
            ...this.externs(),
            ...ir.functions.map((f) => this.function(f)),
            ...(test ? this.tests() : ["fn main() { rt::start(f_0_main) }"]),
        ]
        return [
            "// Made by the Loha compiler. Do not edit.",
            ir.usesUnsafe ? "" : "#![forbid(unsafe_code)]",
            "#![allow(warnings, arithmetic_overflow, unconditional_panic)]",
            runtime({ checked: this.options.checked, test, unsafe: ir.usesUnsafe }),
            ...this.declarations,
            ...code,
            "",
        ].join("\n")
    }

    // Types

    /** The Rust type of a value that is owned. */
    private type(type: Type): string {
        switch (type.kind) {
            case "int":
                return `${type.signed ? "i" : "u"}${type.bits}`
            case "float":
                return `f${type.bits}`
            case "boolean":
                return "bool"
            case "string":
                return "Str"
            case "void":
                return "()"
            case "nullable":
                return this.isBoxed(type.inner) ? `rt::Deep<Option<Box<${this.type(type.inner)}>>>` : `Option<${this.type(type.inner)}>`
            case "array":
                return isDeep(type.item) ? `rt::Deep<Vec<${this.type(type.item)}>>` : `Vec<${this.type(type.item)}>`
            case "map": {
                const map = `rt::Map<${this.type(type.key)}, ${this.type(type.value)}>`
                return isDeep(type.value) ? `rt::Deep<${map}>` : map
            }
            case "pointer":
                return `*mut ${type.item.kind === "void" ? "std::ffi::c_void" : this.type(type.item)}`
            case "handle":
                return `rt::${type.name}`
            case "function":
                return `fn(${type.parameters.map((p) => this.parameter(p.mode, p.type)).join(", ")}) -> ${this.result(type.result, type.throws)}`
            case "choice":
            case "object":
            case "union":
                return this.declared(type)
            default:
                throw new Error("a program with errors reached the Rust output")
        }
    }

    private isBoxed(type: Type): boolean {
        return type.kind === "object" && type.recursive
    }

    private result(type: Type, throws: Type | null): string {
        return throws === null ? this.type(type) : `Result<${this.type(type)}, ${this.type(throws)}>`
    }

    private parameter(mode: Mode, type: Type): string {
        if (mode === "own") return this.type(type)
        if (mode === "mut") return `&mut ${this.type(type)}`
        if (type.kind === "string") return "&Str"
        if (isFree(type)) return this.type(type)
        return type.kind === "nullable" ? `Option<&${this.type(type.inner)}>` : `&${this.type(type)}`
    }

    /** Writes the Rust declaration of a type when it is first used. */
    private declared(type: ObjectType | UnionType | (Type & { kind: "choice" })): string {
        const key = typeKey(type)
        const known = this.types.get(key)
        if (known !== undefined) return known
        const name = type.kind === "object" ? `T${type.id}_${type.name.replace(/[^A-Za-z0-9]/g, "_")}` : `${type.kind === "union" ? "U" : "E"}${this.types.size}`
        this.types.set(key, name)
        const text = type.kind === "object" ? this.objectDeclaration(type, name) : type.kind === "union" ? this.unionDeclaration(type, name) : this.choiceDeclaration(type.texts.toSorted(), name)
        this.declarations.push(text)
        return name
    }

    private objectDeclaration(type: ObjectType, name: string): string {
        const canClone = notCloneable(type) === null
        const lines = [`${type.shared ? "#[repr(C)]\n" : ""}${canClone ? "#[derive(Clone)]\n" : ""}struct ${name} { ${type.fields.map((f) => `f_${f.name}: ${this.type(f.type)}`).join(", ")} }`]
        if (this.options.test && canSample(type)) lines.push(this.sampleObject(name, type.fields))
        return lines.join("\n")
    }

    private sampleObject(name: string, fields: { name: string; type: Type }[]): string {
        return [
            `impl rt::Sample for ${name} {`,
            `    fn sample(r: &mut rt::Random, n: &[i64], size: u32) -> Self { ${name} { ${fields.map((f) => `f_${f.name}: rt::Sample::sample(r, n, size.saturating_sub(1))`).join(", ")} } }`,
            "    fn simpler(&self) -> Vec<Self> {",
            "        let mut list = Vec::new();",
            ...fields.map((f) => `        for v in rt::Sample::simpler(&self.f_${f.name}) { let mut o = self.clone(); o.f_${f.name} = v; list.push(o) }`),
            "        list",
            "    }",
            `    fn show(&self) -> String { let f: Vec<String> = vec![${fields.map((f) => `format!("${f.name}: {}", rt::Sample::show(&self.f_${f.name}))`).join(", ")}]; format!("{{ {} }}", f.join(", ")) }`,
            "}",
        ].join("\n")
    }

    private unionDeclaration(type: UnionType, name: string): string {
        const union = name
        const kinds = kindsOf(type)
        const tag = this.type(kinds)
        const members = type.members.map((m) => ({
            id: m.id,
            type: this.type(m),
            held: this.isBoxed(m) ? `rt::Deep<Option<Box<${this.type(m)}>>>` : this.type(m),
            boxed: this.isBoxed(m),
            tag: this.choice(kinds, kindOf(m)),
        }))
        const lines = [
            `${notCloneable(type) === null ? "#[derive(Clone)]\n" : ""}enum ${name} { ${members.map((m) => `K${m.id}(${m.held})`).join(", ")} }`,
            `impl ${name} {`,
            `    #[inline(always)] fn tag(&self) -> ${tag} { match self { ${members.map((m) => `${name}::K${m.id}(_) => ${m.tag}`).join(", ")} } }`,
        ]
        for (const m of members) {
            const other = members.length > 1 ? ", _ => unreachable!()" : ""
            lines.push(
                `    #[inline(always)] fn get${m.id}(&self) -> &${m.type} { match self { ${name}::K${m.id}(v) => ${m.boxed ? "v.get()" : "v"}${other} } }`,
                `    #[inline(always)] fn change${m.id}(&mut self) -> &mut ${m.type} { match self { ${name}::K${m.id}(v) => ${m.boxed ? "v.get_mut()" : "v"}${other} } }`,
                `    #[inline(always)] fn take${m.id}(self) -> ${m.type} { match self { ${name}::K${m.id}(v) => ${m.boxed ? "v.open()" : "v"}${other} } }`,
            )
        }
        for (const name of new Set(type.members.flatMap((m) => m.fields.map((f) => f.name)))) {
            // Fields that can be read before the kind is known. See `sharedField` in the checker.
            const having = type.members.filter((m) => m.fields.some((f) => f.name === name))
            const types = new Set(having.map((m) => typeKey(m.fields.find((f) => f.name === name)!.type)))
            if (name === "kind" || types.size !== 1) continue
            const field = this.type(having[0]!.fields.find((f) => f.name === name)!.type)
            const other = having.length < type.members.length ? ", _ => unreachable!()" : ""
            lines.push(
                `    #[inline(always)] fn every_${name}(&self) -> &${field} { match self { ${having.map((m) => `${union}::K${m.id}(_) => &self.get${m.id}().f_${name}`).join(", ")}${other} } }`,
                `    #[inline(always)] fn everyMut_${name}(&mut self) -> &mut ${field} { match self { ${having.map((m) => `${union}::K${m.id}(_) => &mut self.change${m.id}().f_${name}`).join(", ")}${other} } }`,
            )
        }
        lines.push("}")
        if (this.options.test && canSample(type)) {
            // With no size left, only parts that cannot contain more of themselves are used.
            const small = type.members.map((m, i) => (m.recursive ? -1 : i)).filter((i) => i >= 0)
            const wrap = (m: (typeof members)[number], value: string) => `${name}::K${m.id}(${value})`
            lines.push(
                `impl rt::Sample for ${name} {`,
                "    fn sample(r: &mut rt::Random, n: &[i64], size: u32) -> Self {",
                `        let small: &[u64] = &[${small.join(", ")}];`,
                `        let which = if size == 0 && !small.is_empty() { small[r.below(small.len() as u64) as usize] } else { r.below(${members.length}) };`,
                `        match which { ${members.map((m, i) => `${i === members.length - 1 ? "_" : i} => { let v: ${m.type} = rt::Sample::sample(r, n, size); ${wrap(m, m.boxed ? `<${m.held} as Nullable>::some(v)` : "v")} }`).join(", ")} }`,
                "    }",
                `    fn simpler(&self) -> Vec<Self> { match self { ${members.map((m) => `${name}::K${m.id}(_) => self.get${m.id}().simpler().into_iter().map(|v| ${wrap(m, m.boxed ? `<${m.held} as Nullable>::some(v)` : "v")}).collect()`).join(", ")} } }`,
                `    fn show(&self) -> String { match self { ${members.map((m) => `${name}::K${m.id}(_) => rt::Sample::show(self.get${m.id}())`).join(", ")} } }`,
                "}",
            )
        }
        return lines.join("\n")
    }

    private choiceDeclaration(texts: string[], name: string): string {
        const lines = [
            `#[derive(Clone, Copy, PartialEq, Eq, Hash)]\nenum ${name} { ${texts.map((_, i) => `V${i}`).join(", ")} }`,
            `impl ${name} { fn text(self) -> &'static str { match self { ${texts.map((t, i) => `${name}::V${i} => ${rustText(t)}`).join(", ")} } } }`,
            `impl std::fmt::Display for ${name} { fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str(self.text()) } }`,
        ]
        if (this.options.test) {
            lines.push(
                `impl rt::Sample for ${name} {`,
                `    fn sample(r: &mut rt::Random, _: &[i64], _: u32) -> Self { [${texts.map((_, i) => `${name}::V${i}`).join(", ")}][r.below(${texts.length}) as usize] }`,
                "    fn simpler(&self) -> Vec<Self> { Vec::new() }",
                '    fn show(&self) -> String { format!("{:?}", self.text()) }',
                "}",
            )
        }
        return lines.join("\n")
    }

    private choice(type: Type & { kind: "choice" }, text: string): string {
        return `${this.type(type)}::V${type.texts.toSorted().indexOf(text)}`
    }

    // Functions

    private externs(): string[] {
        const lines: string[] = []
        for (const e of this.ir.externs) {
            const link = e.library === null ? "" : `#[link(name = ${rustText(e.library)})]\n`
            const parameters = e.parameters.map((t, i) => `a${i}: ${this.cType(t)}`).join(", ")
            lines.push(`mod c_${e.name} { use super::*; ${link}extern "C" { #[link_name = ${rustText(e.name)}] pub fn call(${parameters}) -> ${this.type(e.result)}; } }`)
        }
        return lines
    }

    private cType(type: Type): string {
        if (type.kind !== "function") return this.type(type)
        return `extern "C" fn(${type.parameters.map((p) => this.type(p.type)).join(", ")}) -> ${this.type(type.result)}`
    }

    /** A function that C can call, which calls the Loha one. */
    private callback(id: string): string {
        const name = `k_${id}`
        if (!this.callbacks.has(name)) {
            this.callbacks.add(name)
            const f = this.ir.functions.find((g) => g.id === id)!
            const parameters = f.parameters.map((p, i) => `a${i}: ${this.type(p.local.type)}`).join(", ")
            this.declarations.push(`extern "C" fn ${name}(${parameters}) -> ${this.type(f.result)} { f_${id}(${f.parameters.map((_, i) => `a${i}`).join(", ")}) }`)
        }
        return name
    }

    /** Functions that can end up calling themselves. They check that there is room for another call. */
    private findRecursive(): Set<string> {
        const calls = new Map<string, Set<string>>()
        const values = new Set<string>()
        const unknown = new Set<string>()
        for (const f of this.ir.functions) {
            const found = new Set<string>()
            calls.set(f.id, found)
            const search = (value: unknown): void => {
                if (typeof value !== "object" || value === null) return
                const node = value as Record<string, unknown>
                if (node.kind === "call" && typeof node.callee === "string") found.add(node.callee)
                // A call through a value can reach any function that is used as one.
                if ((node.kind === "call" && typeof node.callee !== "string") || node.kind === "extern" || (node.kind === "builtin" && node.name === "sort_by")) unknown.add(f.id)
                if (node.kind === "function") values.add(node.id as string)
                for (const [key, v] of Object.entries(node)) if (!["type", "local", "label", "span", "member", "throws"].includes(key)) search(v)
            }
            search([f.body, f.requires, f.ensures])
        }
        for (const id of unknown) for (const v of values) calls.get(id)!.add(v)
        // Tarjan's way to find circles, which looks at each call once. `path` is the way to where it is now.
        const result = new Set<string>()
        const order = new Map<string, number>()
        const lowest = new Map<string, number>()
        const open: string[] = []
        const isOpen = new Set<string>()
        for (const start of calls.keys()) {
            if (order.has(start)) continue
            const path: { id: string; next: Iterator<string> }[] = []
            const enter = (id: string) => {
                order.set(id, order.size)
                lowest.set(id, order.get(id)!)
                open.push(id)
                isOpen.add(id)
                path.push({ id, next: (calls.get(id) ?? new Set<string>()).values() })
            }
            enter(start)
            while (path.length > 0) {
                const { id, next } = path.at(-1)!
                const { value: to, done } = next.next()
                if (!done) {
                    if (!order.has(to)) enter(to)
                    else if (isOpen.has(to)) lowest.set(id, Math.min(lowest.get(id)!, order.get(to)!))
                    continue
                }
                path.pop()
                const from = path.at(-1)
                if (from !== undefined) lowest.set(from.id, Math.min(lowest.get(from.id)!, lowest.get(id)!))
                if (lowest.get(id) !== order.get(id)) continue
                const circle = open.splice(open.lastIndexOf(id))
                for (const f of circle) {
                    isOpen.delete(f)
                    if (circle.length > 1 || calls.get(f)?.has(f)) result.add(f)
                }
            }
        }
        return result
    }

    private function(f: IrFunction): string {
        this.throws = f.throws
        const parameters = f.parameters.map((p) => `${p.mode === "own" ? "mut " : ""}${localName(p.local)}: ${this.parameter(p.mode, p.local.type)}`).join(", ")
        const result = this.result(f.result, f.throws)
        const promises = this.options.checked && f.requires.length + f.ensures.length > 0
        const lines = [`fn f_${f.id}${promises ? "_body" : ""}(${parameters}) -> ${result} {`, ...(this.recursive.has(f.id) ? [`    rt::room(${rustText(place(f.span))});`] : []), ...this.body(f.body)]
        // The checker has proved this is never reached; Rust cannot always see it.
        if (f.result.kind !== "void") lines.push("    unreachable!()")
        else if (f.throws !== null) lines.push("    Ok(())")
        lines.push("}")
        if (promises) {
            const at = rustText(place(f.span))
            const check = (p: { condition: IrExpression; text: string }, code: string, word: string) =>
                `if !${this.value(p.condition)} { rt::stop("${code}", ${rustText(`\`${f.name}\` ${word} ${p.text}`)}, ${at}) }`
            lines.push(`fn f_${f.id}(${parameters}) -> ${result} {`)
            lines.push(...f.requires.map((p) => `    ${check(p, "L0607", "requires")}`))
            const given = f.parameters.map((p) => localName(p.local)).join(", ")
            lines.push(`    let result = f_${f.id}_body(${given});`)
            const ensures = f.ensures.map((p) => check(p, "L0608", "ensures"))
            if (ensures.length > 0) {
                // The promise looks at the result in place.
                const bind = f.resultLocal === null ? "" : `let ${localName(f.resultLocal)} = result; `
                const back = f.resultLocal === null ? "result" : localName(f.resultLocal)
                if (f.throws === null) lines.push(`    ${bind}${ensures.join(" ")} ${back}`)
                else lines.push(`    match result { Ok(result) => { ${bind}${ensures.join(" ")} Ok(${back}) } Err(e) => Err(e) }`)
            } else lines.push("    result")
            lines.push("}")
        }
        return lines.join("\n")
    }

    private tests(): string[] {
        const lines: string[] = []
        const runs: string[] = []
        this.ir.tests.forEach((t, i) => {
            this.throws = null
            lines.push(`fn t_${i}() {`, ...this.body(t.body), "}")
            runs.push(`r.test(${rustText(t.name)}, t_${i});`)
        })
        for (const f of this.ir.functions) {
            if (f.requires.length + f.ensures.length === 0) continue
            const name = rustText(`${f.name} keeps its promise`)
            const odd = f.parameters.find((p) => !canSample(p.local.type))
            const reach = this.reachesOutside(f.id)
            if (f.parameters.length > 0 && (odd !== undefined || reach !== null)) {
                runs.push(`r.skip(${name}, ${rustText(odd !== undefined ? `values of type ${typeName(odd.local.type)} cannot be generated` : `it uses ${reach}, which reaches outside the program`)});`)
                continue
            }
            if (reach !== null) {
                runs.push(`r.skip(${name}, ${rustText(`it uses ${reach}, which reaches outside the program`)});`)
                continue
            }
            const type = `P${f.id}`
            const fields = f.parameters.map((p) => ({ name: p.local.name, type: p.local.type }))
            lines.push(`#[derive(Clone)] struct ${type} { ${fields.map((p) => `f_${p.name}: ${this.type(p.type)}`).join(", ")} }`, this.sampleObject(type, fields))
            // `requires` only looks at values, so every parameter can be a view of the sample.
            const looks = f.parameters.map((p) => `let ${localName(p.local)} = ${p.mode === "mut" ? `&p.f_${p.local.name}` : p.mode === "own" ? `p.f_${p.local.name}.clone()` : this.lent(`p.f_${p.local.name}`, p.local.type)};`)
            const all = f.requires.map((p) => this.value(p.condition)).join(" && ") || "true"
            lines.push(`fn a_${f.id}(p: &${type}) -> bool { ${looks.join(" ")} ${all} }`)
            const values = f.parameters.map((p) => (p.mode === "mut" ? `&mut p.f_${p.local.name}` : p.mode === "own" ? `p.f_${p.local.name}` : this.lent(`p.f_${p.local.name}`, p.local.type)))
            lines.push(`fn r_${f.id}(mut p: ${type}) { f_${f.id}(${values.join(", ")}); }`)
            lines.push(`fn s_${f.id}(p: &${type}) -> String { let v: Vec<String> = vec![${fields.map((p) => `rt::Sample::show(&p.f_${p.name})`).join(", ")}]; format!("${f.name}({})", v.join(", ")) }`)
            const numbers = f.numbers.filter((n) => n >= -(1n << 63n) && n < 1n << 63n)
            runs.push(`r.promise::<${type}>(${name}, &[${numbers.map((n) => (n === -(1n << 63n) ? "i64::MIN" : `${n}`)).join(", ")}], a_${f.id}, r_${f.id}, s_${f.id});`)
        }
        lines.push(`fn run_all(r: &mut rt::Report) {\n    ${runs.join("\n    ")}\n}`, "fn main() { rt::start(|| rt::run_tests(run_all)) }")
        return lines
    }

    /** How a value is passed to a function that only reads it. */
    private lent(value: string, type: Type): string {
        if (type.kind === "string") return `&${value}`
        if (isFree(type)) return `${value}.clone()`
        return type.kind === "nullable" ? `Nullable::view(&${value})` : `&${value}`
    }

    /** The name of something with effects outside the program that a function can call, or null. */
    private reachesOutside(id: string, seen = new Set<string>()): string | null {
        if (seen.has(id)) return null
        seen.add(id)
        const f = this.ir.functions.find((g) => g.id === id)
        const search = (value: unknown): string | null => {
            if (typeof value !== "object" || value === null) return null
            const node = value as Record<string, unknown>
            if (node.kind === "builtin" && outside.has(node.name as string)) return node.name as string
            if (node.kind === "extern") return node.name as string
            if (node.kind === "block" && node.unsafe === true) return "unsafe"
            const next = node.kind === "call" && typeof node.callee === "string" ? node.callee : node.kind === "function" && typeof node.id === "string" ? node.id : null
            const found = next === null ? null : this.reachesOutside(next, seen)
            if (found !== null) return found
            for (const [key, v] of Object.entries(node)) {
                if (["type", "local", "label", "span", "member", "throws"].includes(key)) continue
                const inner = search(v)
                if (inner !== null) return inner
            }
            return null
        }
        return f === undefined ? null : search([f.body, f.requires, f.ensures])
    }

    // Statements

    private body(body: IrStatement[]): string[] {
        return body.flatMap((s) => this.statement(s)).map((line) => `    ${line}`)
    }

    private statement(s: IrStatement): string[] {
        switch (s.kind) {
            case "let": {
                const type = s.local.storage === "view" ? this.parameter("read", s.local.type) : this.type(s.local.type)
                return [`let mut ${localName(s.local)}: ${type} = ${this.value(s.value)};`]
            }
            case "set":
                if (s.place.kind === "local" && s.place.local.storage !== "loan") return [`${localName(s.place.local)} = ${this.value(s.value)};`]
                return this.withPlace(s.place, (at) => `let value = ${this.value(s.value)}; ${at} = value;`)
            case "update": {
                const by = (a: string, b: string) => this.arithmetic(s.operator, s.place.type, a, b, s.span)
                if (s.place.kind === "local") return [`${this.at(s.place, true)} = ${by(this.at(s.place, false), this.value(s.value))};`]
                return this.withPlace(s.place, (at) => `let value = ${this.value(s.value)}; let place = &mut ${at}; *place = ${by("*place", "value")};`)
            }
            case "append": {
                // The new part is worked out first, because it may use the text that changes.
                const { value } = s
                return this.withPlace(s.place, (at) => {
                    if (value.kind === "string") return `${at}.append(${rustText(value.value)});`
                    if (!s.shares && !hasPosition(s.place)) {
                        // Without its own text in the new part, the pieces can go straight to the end.
                        if (value.kind === "text") return `${at}.append_made(${this.pattern(value)});`
                        const parts = joined(value)
                        if (parts.length > 1) return `${at}.append_all(&[${parts.map((p) => this.text(p)).join(", ")}]);`
                    }
                    return `let part = ${this.value(value)}${s.shares && value.kind === "use" ? ".clone()" : ""}; ${at}.append(part.as_str());`
                })
            }
            case "do":
                return [`${this.value(s.value)};`]
            case "block":
                return [s.unsafe ? "unsafe {" : "{", ...this.body(s.body), "}"]
            case "if": {
                const lines: string[] = []
                let at = s
                while (true) {
                    lines.push(`${at === s ? "" : "} else "}if ${this.value(at.condition)} {`, ...this.body(at.then))
                    const [next] = at.otherwise
                    if (at.otherwise.length !== 1 || next!.kind !== "if") break
                    at = next as typeof s
                }
                if (at.otherwise.length > 0) lines.push("} else {", ...this.body(at.otherwise))
                return [...lines, "}"]
            }
            case "while":
                return [`'l${s.label.id}: while ${this.value(s.condition)} {`, ...this.body(s.body), "}"]
            case "range":
                return [`'l${s.label.id}: for ${localName(s.local)} in ${this.value(s.from)}..${this.value(s.to)} {`, ...this.body(s.body), "}"]
            case "each": {
                const { type } = s.local
                const items = isPlain(type) ? ".copied()" : type.kind === "nullable" && !isFree(type) ? ".map(Nullable::view)" : ""
                return [`'l${s.label.id}: for mut ${localName(s.local)} in (${this.value(s.list)}).iter()${items} {`, ...this.body(s.body), "}"]
            }
            case "switch": {
                const { type } = s.value
                const value = type.kind === "string" ? this.text(s.value) : this.value(s.value)
                const test = (t: IrLiteral) => (t.kind === "string" && type.kind === "string" ? rustText(t.value) : this.literal(t))
                const lines = [`'l${s.label.id}: { match ${value} {`]
                for (const c of s.cases) lines.push(`    ${c.tests.map(test).join(" | ")} => {`, ...this.body(c.body).map((l) => `    ${l}`), "    }")
                if (s.otherwise !== null) lines.push("    _ => {", ...this.body(s.otherwise).map((l) => `    ${l}`), "    }")
                else lines.push("    _ => unreachable!(),")
                return [...lines, "} }"]
            }
            case "return": {
                const value = s.value === null ? (this.throws === null ? "" : " Ok(())") : this.throws === null ? ` ${this.value(s.value)}` : ` Ok(${this.value(s.value)})`
                return [`return${value};`]
            }
            case "throw":
                return [`return Err(${this.value(s.value)});`]
            case "assert":
                return [`if !${this.value(s.condition)} { rt::stop("L0609", ${rustText(`this is not true: ${s.text}`)}, ${rustText(place(s.span))}) }`]
            case "break":
            case "continue":
                return [`${s.kind} 'l${s.label.id};`]
        }
    }

    // Places

    /** A statement that changes a place. Its positions are worked out before anything else. */
    private withPlace(place: IrExpression, write: (at: string) => string): string[] {
        const before: string[] = []
        const text = write(this.at(this.settled(place, before), true))
        return [before.length > 0 || text.startsWith("let ") ? `{ ${[...before, text].join(" ")} }` : text]
    }

    /** The same place, with each position in it already worked out in `before`, from left to right. */
    private settled(place: IrExpression, before: string[]): IrExpression {
        if (!isPlace(place) || !("of" in place)) return place
        const of = this.settled(place.of, before)
        if (place.kind !== "index" || isFixed(place.index)) return { ...place, of }
        return { ...place, of, index: { ...place.index, kind: "use", how: "copy", place: this.keep(this.value(place.index), place.index, before) } }
    }

    /** Stores a value in a Rust variable that Loha code cannot see. */
    private keep(value: string, { type, span }: IrExpression, before: string[]): IrExpression {
        // No variable of the program has the id 0.
        const local: Local = { id: 0, name: `t${this.temporary++}`, type, storage: "owner", span }
        before.push(`let ${localName(local)} = ${value};`)
        return { kind: "local", local, type, span }
    }

    /** Rust for the place itself, which can be read, borrowed or assigned to. */
    private at(e: IrExpression, change: boolean): string {
        switch (e.kind) {
            case "local":
                return e.local.storage === "owner" ? localName(e.local) : `(*${localName(e.local)})`
            case "constant":
                return `C_${e.id}`
            case "field":
                if (e.of.type.kind === "union") return `(*${this.at(e.of, change)}.${change ? "everyMut" : "every"}_${e.name}())`
                return `${this.at(e.of, change)}.f_${e.name}`
            case "index":
                return change
                    ? `(*rt::at_mut(${this.value(e.index)}, &mut ${this.at(e.of, true)}, ${rustText(place(e.span))}))`
                    : `(*rt::at(&${this.at(e.of, false)}, ${this.value(e.index)}, ${rustText(place(e.span))}))`
            case "open":
                if (isOption(e.of)) return `(*rt::some(${this.option(e.of)}))`
                return change ? `(*Nullable::get_mut(&mut ${this.at(e.of, true)}))` : `(*Nullable::get(&${this.at(e.of, false)}))`
            case "member":
                return `(*${this.at(e.of, change)}.${change ? "change" : "get"}${e.member.id}())`
            default:
                return `(${this.value(e)})`
        }
    }

    /** A place whose borrowed form is already an `Option<&T>`. */
    private option(e: IrExpression): string {
        if (e.kind === "lookup") return `rt::map_get(&${this.at(e.of, false)}, ${this.reference(e.key)})`
        if (e.kind === "local") return localName(e.local)
        return this.value(e)
    }

    private reference(e: IrExpression): string {
        return e.kind === "use" && e.how === "view" ? this.value(e) : `&${this.value(e)}`
    }

    private use(e: IrExpression & { kind: "use" }): string {
        const p = e.place
        switch (e.how) {
            case "copy":
                if (p.kind === "lookup") return `${this.option(p)}.cloned()`
                return isPlain(p.type) ? this.at(p, false) : `${this.at(p, false)}.clone()`
            case "change":
                return `&mut ${this.at(p, true)}`
            case "move":
                return this.taken(p)
            case "view":
                if (p.kind === "null") return "None"
                if (isOption(p)) return this.option(p)
                if (p.kind === "local" && p.local.storage === "view") return localName(p.local)
                if (p.type.kind === "nullable" && !isFree(p.type)) return `Nullable::view(&${this.at(p, false)})`
                return `&${this.at(p, false)}`
        }
    }

    private taken(e: IrExpression): string {
        switch (e.kind) {
            case "local":
                return localName(e.local)
            case "field":
                return `(${this.taken(e.of)}).f_${e.name}`
            case "open":
                return `Nullable::open(${this.taken(e.of)})`
            case "member":
                return `(${this.taken(e.of)}).take${e.member.id}()`
            default:
                return this.value(e)
        }
    }

    // Expressions

    literal(e: IrLiteral): string {
        switch (e.kind) {
            case "int":
                return parenthesizeNegative(`${e.value}_${this.type(e.type)}`)
            case "float":
                return parenthesizeNegative(`${Object.is(e.value, -0) ? "-0" : e.value}_${this.type(e.type)}`)
            case "boolean":
                return String(e.value)
            case "string":
                return e.type.kind === "choice" ? this.choice(e.type, e.value) : `Str::Literal(${rustText(e.value)})`
        }
    }

    private value(e: IrExpression): string {
        switch (e.kind) {
            case "int":
            case "float":
            case "boolean":
            case "string":
                return this.literal(e)
            case "use":
                return this.use(e)
            case "null":
                return `<${this.type(e.type)} as Nullable>::none()`
            case "some":
                return e.view ? `Some(${this.value(e.value)})` : `<${this.type(e.type)} as Nullable>::some(${this.value(e.value)})`
            case "object":
                return `${this.type(e.type)} { ${e.fields.map((f) => `f_${f.name}: ${this.value(f.value)}`).join(", ")} }`
            case "array": {
                const items = `vec![${e.items.map((i) => this.value(i)).join(", ")}]`
                return e.type.kind === "array" && isDeep(e.type.item) ? `rt::Deep::new(${items})` : items
            }
            case "newMap":
                return `<${this.type(e.type)}>::default()`
            case "clone":
                return e.value.kind === "use" && e.value.place.type.kind === "nullable" && !isFree(e.value.place.type)
                    ? this.cloneNullable(e.value)
                    : `(${this.value(e.value)}).clone()`
            case "widen":
                return this.widen(e.value, e.type as UnionType)
            case "isNull": {
                const of = e.of.kind === "use" ? e.of.place : e.of
                return isOption(of) ? `${this.option(of)}.is_none()` : `${this.at(of, false)}.is_none()`
            }
            case "tag":
                return `${this.at(e.of.kind === "use" ? e.of.place : e.of, false)}.tag()`
            case "unary": {
                const value = this.value(e.value)
                if (e.operator === "-") return e.type.kind === "int" ? `Int::neg(${value}, ${rustText(place(e.span))})` : `(-${value})`
                return `(!${value})`
            }
            case "binary":
                return this.binary(e)
            case "text":
                return `Str::made(${this.pattern(e)})`
            case "convert":
                return this.convert(e)
            case "function":
                return `f_${e.id}`
            case "call":
                return this.call(typeof e.callee === "string" ? `f_${e.callee}` : `(${this.value(e.callee)})`, e.arguments)
            case "extern":
                return this.call(`c_${e.name}::call`, e.arguments, [], true)
            case "builtin":
                return this.builtin(e)
            case "try": {
                const from = (e.value as { throws: Type }).throws
                const error = typeKey(from) === typeKey(e.throws) ? "e" : this.widenText("e", from, e.throws as UnionType)
                return `(match ${this.value(e.value)} { Ok(v) => v, Err(e) => return Err(${error}) })`
            }
            case "catch": {
                const value = this.value(e.value)
                if (!("body" in e.other)) return `(match ${value} { Ok(v) => v, Err(_) => ${this.value(e.other)} })`
                const end = e.type.kind === "void" ? "" : " unreachable!()"
                const good = e.type.kind === "void" ? "Ok(_) => ()" : "Ok(v) => v"
                return `(match ${value} { ${good}, Err(mut ${localName(e.other.local)}) => {\n${this.body(e.other.body).join("\n")}${end}\n} })`
            }
            default:
                if (isPlace(e)) throw new Error(`a ${e.kind} was not marked with what happens to it`)
                throw new Error("a program with errors reached the Rust output")
        }
    }

    private pattern(e: IrExpression & { kind: "text" }): string {
        const pattern = e.parts.map((p) => (typeof p === "string" ? rustText(p.replace(/[{}]/g, "$&$&")).slice(1, -1) : "{}")).join("")
        const values = e.parts.flatMap((p) => (typeof p === "string" ? [] : [`, ${this.shown(p)}`]))
        return `format_args!("${pattern}"${values.join("")})`
    }

    private cloneNullable(e: IrExpression & { kind: "use" }): string {
        const type = e.place.type as Type & { kind: "nullable" }
        return `(match ${this.use(e)} { Some(v) => <${this.type(type)} as Nullable>::some(v.clone()), None => <${this.type(type)} as Nullable>::none() })`
    }

    private widen(value: IrExpression, to: UnionType): string {
        return this.widenText(this.value(value), value.type, to)
    }

    private widenText(value: string, from: Type, to: UnionType): string {
        const name = this.type(to)
        if (from.kind === "object") {
            return `${name}::K${from.id}(${this.isBoxed(from) ? `<rt::Deep<Option<Box<${this.type(from)}>>> as Nullable>::some(${value})` : value})`
        }
        const source = this.type(from)
        return `(match ${value} { ${(from as UnionType).members.map((m) => `${source}::K${m.id}(v) => ${name}::K${m.id}(v)`).join(", ")} })`
    }

    /**
     * When a call changes one of its arguments, the others are worked out
     * first, from left to right. Rust would otherwise see the change begin too
     * early.
     */
    private call(name: string, list: IrExpression[], extra: string[] = [], toC = false): string {
        const give = (a: IrExpression) => (toC && a.kind === "function" ? this.callback(a.id) : this.value(a))
        const changes = list.some((a) => a.kind === "use" && a.how === "change")
        if (!changes) return `${name}(${[...list.map(give), ...extra].join(", ")})`
        const before: string[] = []
        let callee = name
        if (name.startsWith("(")) before.push(`let ${(callee = `a${this.temporary++}`)} = ${name};`)
        const values = list.map((a) => {
            if (isFixed(a)) return give(a)
            if (a.kind === "use" && a.how === "change") return this.value({ ...a, place: this.settled(a.place, before) })
            const look = a.kind === "some" && a.view ? a.value : a
            if (look.kind === "use" && look.how === "view" && look.place.kind !== "null") {
                const place = this.named(look.place, before)
                const value = this.value(look === a ? { ...look, place } : { ...(a as typeof a & { kind: "some" }), value: { ...look, place } })
                if (!hasPosition(place)) return value
                const temp = `a${this.temporary++}`
                before.push(`let ${temp} = ${value};`)
                return temp
            }
            const temp = `a${this.temporary++}`
            before.push(`let ${temp} = ${give(a)};`)
            return temp
        })
        const call = `${callee}(${[...values, ...extra].join(", ")})`
        return before.length === 0 ? call : `{ ${before.join(" ")} ${call} }`
    }

    /** The same place, inside a variable that lives until the end of the call. */
    private named(place: IrExpression, before: string[]): IrExpression {
        if (rootOf(place) !== null) return place
        if (isPlace(place) && "of" in place) return { ...place, of: this.named(place.of, before) }
        return this.keep(this.value(place), place, before)
    }

    private builtin(e: IrExpression & { kind: "builtin" }): string {
        const { name, type } = e
        const at = rustText(place(e.span))
        if (name === "print" && e.arguments[0]!.kind === "text") return `rt::print(${this.pattern(e.arguments[0]!)})`
        if (name === "print") return `rt::print(format_args!("{}", ${this.shown(e.arguments[0]!)}))`
        if (name === "sort_by") return this.sortBy(e)
        const full = optionalLast[name]
        const extra: string[] = []
        let list = e.arguments
        let last: IrExpression | null = null
        if (full !== undefined) {
            if (list.length === full) last = list.at(-1)!
            list = list.slice(0, full - 1)
            extra.push(last === null ? "None" : `Some(${this.value(last)})`)
        }
        if (needsPlace.has(name)) extra.push(at)
        const generic = name === "nullPointer" && type.kind === "pointer" ? `::<${type.item.kind === "void" ? "std::ffi::c_void" : this.type(type.item)}>` : ""
        const call = this.call(`rt::${name}${generic}`, list, extra)
        if (e.throws !== null && e.throws.kind === "object") {
            const [kind, ...fields] = e.throws.fields
            const made = `${this.type(e.throws)} { f_kind: ${this.choice(kind!.type as Type & { kind: "choice" }, kindOf(e.throws))}, ${fields.map((f) => `f_${f.name}: ${f.name}`).join(", ")} }`
            const right = name === "runProgram" ? `.map(|(f_code, f_output, f_errors)| ${this.type(type)} { f_code, f_output, f_errors })` : ""
            return `${call}${right}.map_err(|[${fields.map((f) => f.name).join(", ")}]| ${made})`
        }
        if (name === "array_pop" || name === "map_take") {
            const from = e.arguments[0]!.type
            const item = from.kind === "array" ? from.item : from.kind === "map" ? from.value : type
            // Nothing there and `null` there are the same.
            if (item.kind === "nullable") return `(${call}).unwrap_or_else(|| <${this.type(item)} as Nullable>::none())`
            if (type.kind === "nullable" && this.isBoxed(type.inner)) return `rt::deep(${call})`
        }
        const makesArray = name === "array_slice" || name === "filled"
        if (makesArray && type.kind === "array" && isDeep(type.item)) return `rt::Deep::new(${call})`
        return call
    }

    private sortBy(e: IrExpression & { kind: "builtin" }): string {
        const [list, order] = e.arguments as [IrExpression, IrExpression]
        const item = (list.type as Type & { kind: "array" }).item
        const pass = (x: string) => (isPlain(item) ? `*${x}` : item.kind === "string" ? x : isFree(item) ? `${x}.clone()` : item.kind === "nullable" ? `Nullable::view(${x})` : x)
        const before: string[] = []
        const place = list.kind === "use" ? { ...list, place: this.settled(list.place, before) } : list
        return `{ ${before.join(" ")} let order = ${this.value(order)}; rt::sort_by(${this.value(place)}, |a, b| order(${pass("a")}, ${pass("b")})) }`
    }

    private binary(e: IrExpression & { kind: "binary" }): string {
        const type = e.left.type
        if (type.kind === "string") {
            if (e.operator === "+") return `Str::join(&[${joined(e).map((p) => this.text(p)).join(", ")}])`
            return `(${this.bytes(e.left)} ${rustOperator(e.operator)} ${this.bytes(e.right)})`
        }
        // Rust looks at values that are not numbers, so a copy is needed when the right side changes the left one.
        const copied = type.kind !== "int" && type.kind !== "float" && e.left.kind === "use" && e.left.how === "copy"
        return this.arithmetic(e.operator, type, copied ? `{ ${this.value(e.left)} }` : this.value(e.left), this.value(e.right), e.span)
    }

    private arithmetic(operator: string, type: Type, a: string, b: string, span: Span): string {
        const method = { "+": "add", "-": "sub", "*": "mul", "/": "div", "%": "rem", "<<": "shl", ">>": "shr" }[operator]
        if (type.kind === "int" && method !== undefined) return `Int::${method}(${a}, ${b}, ${rustText(place(span))})`
        return `(${a} ${rustOperator(operator)} ${b})`
    }

    private convert(e: IrExpression & { kind: "convert" }): string {
        const value = this.value(e.value)
        const from = e.value.type
        const to = e.type
        if (to.kind === "string") return `Str::Literal(${value}.text())`
        if (to.kind === "int" && from.kind === "float") return `<${this.type(to)} as Int>::from_float(${value} as f64, ${rustText(place(e.span))})`
        if (to.kind === "int" && from.kind === "int" && !fitsInside(from, to)) {
            return `<${this.type(to)} as Int>::narrow(Int::wide(${value}), ${rustText(place(e.span))})`
        }
        return `(${value} as ${this.type(to)})`
    }

    /** For printing. Plain values are copied, so that showing one never holds on to its variable. */
    private shown(e: IrExpression): string {
        if (e.kind === "string" && e.type.kind === "string") return rustText(e.value)
        if (e.type.kind === "float") return `rt::Float(${this.value(e)})`
        return e.kind === "use" && e.how === "copy" ? `{ ${this.value(e)} }` : this.value(e)
    }

    /** The bytes of a text, which compare in the same order as the text. */
    private bytes(e: IrExpression): string {
        if (e.kind === "string") return `${rustText(e.value)}.as_bytes()`
        return e.kind === "use" && e.how === "view" ? `${this.at(e.place, false)}.as_bytes()` : `${this.value(e)}.as_bytes()`
    }

    /** A Rust `&str`. */
    private text(e: IrExpression): string {
        if (e.kind === "string") return rustText(e.value)
        return e.kind === "use" && e.how === "view" ? `${this.at(e.place, false)}.as_str()` : `${this.value(e)}.as_str()`
    }
}

/** The parts of `a + b + c`, so that the text is made once. */
function joined(e: IrExpression): IrExpression[] {
    return e.kind === "binary" && e.operator === "+" && e.type.kind === "string" ? [...joined(e.left), ...joined(e.right)] : [e]
}

/** Whether a place depends on a position or key that has to be worked out. */
function hasPosition(place: IrExpression): boolean {
    if (!isPlace(place) || !("of" in place)) return false
    return hasPosition(place.of) || (place.kind === "index" && !isFixed(place.index)) || (place.kind === "lookup" && !isFixed(place.key))
}

/** The same value whenever it is worked out. */
function isFixed(e: IrExpression): boolean {
    return e.kind === "int" || e.kind === "boolean" || e.kind === "function" || (e.kind === "use" && e.place.kind === "constant")
}

function isOption(e: IrExpression): boolean {
    return e.kind === "lookup" || (e.kind === "local" && e.local.storage === "view" && e.type.kind === "nullable" && !isFree(e.type))
}

function localName(l: Local): string {
    return `v${l.id}_${l.name}`
}

/** Only the name of the file, so that a program does not contain the folders of the person who built it. */
function place(span: Span): string {
    return `${span.file.split("/").at(-1)}:${span.line}:${span.column}`
}

/** Whether test values of this type can be made. */
function canSample(type: Type, seen = new Set<number>()): boolean {
    switch (type.kind) {
        case "int":
        case "float":
        case "boolean":
        case "string":
        case "choice":
            return true
        case "nullable":
            return canSample(type.inner, seen)
        case "array":
            return canSample(type.item, seen)
        case "map":
            return canSample(type.key, seen) && canSample(type.value, seen)
        case "object":
            if (seen.has(type.id)) return true
            seen.add(type.id)
            return type.fields.every((f) => canSample(f.type, seen))
        case "union":
            return type.members.every((m) => canSample(m, seen))
        default:
            return false
    }
}

function rustOperator(operator: string): string {
    return operator === "===" ? "==" : operator === "!==" ? "!=" : operator
}

/** True when every value of `from` is also a value of `to`. */
function fitsInside(from: Type & { kind: "int" }, to: Type & { kind: "int" }): boolean {
    if (from.signed === to.signed) return to.bits >= from.bits
    return !from.signed && to.bits > from.bits
}

/** A Rust string. Everything unusual is escaped, so invisible characters cannot cause trouble. */
function rustText(text: string): string {
    let out = ""
    for (const c of text) {
        const code = c.codePointAt(0)!
        if (c === '"' || c === "\\") out += `\\${c}`
        else if (code >= 0x20 && code < 0x7f) out += c
        else out += `\\u{${code.toString(16)}}`
    }
    return `"${out}"`
}

function parenthesizeNegative(text: string): string {
    return text.startsWith("-") ? `(${text})` : text
}
