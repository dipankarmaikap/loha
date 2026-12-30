/**
 * Programs that mean the same must be treated the same: other names, an extra
 * block, a value in a variable first, or twice as much code.
 */
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import * as builtins from "../src/check/builtins"
import { compile } from "../src/compiler/compile"
import { lex } from "../src/syntax/lexer"
import { parse } from "../src/syntax/parser"
import type { Block, Expression, Program, Statement } from "../src/syntax/ast"
import { execute, files, main } from "./helpers"

const root = join(import.meta.dir, "..")
const programs = ["examples", "examples/programs", "tests/fuzz"].flatMap((folder) =>
    readdirSync(join(root, folder)).filter((f) => f.endsWith(".loha")).map((f): [string, string] => [`${folder}/${f}`, readFileSync(join(root, folder, f), "utf8")]),
)
/** Prints the same every time and needs nothing from outside. */
const alone = (name: string) => name.startsWith("tests/fuzz/") || /^examples\/\w+\.loha$/.test(name)

function rust(source: string): string {
    const result = compile("main.loha", files(source), { checked: true })
    if (result.rust === null) throw new Error(result.diagnostics.map((d) => `${d.code} ${d.message} (line ${d.span.line}: ${source.split("\n")[d.span.line - 1]})`).join("\n"))
    return result.rust
}

function parsed(source: string): Program {
    return parse(lex(source, "main.loha").tokens).program
}

type Insert = [at: number, text: string]
function insert(source: string, all: Insert[]): string {
    for (const [at, text] of all.toSorted((a, b) => b[0] - a[0])) source = source.slice(0, at) + text + source.slice(at)
    return source
}

/** Every block of a program with its statements, from the outside in. */
function blocks(program: Program): Block[] {
    const found: Block[] = []
    const value = (e: Expression | null | undefined): void => {
        if (e?.kind === "catch" && "body" in e.other) block(e.other.body)
    }
    const statement = (s: Statement): void => {
        if ("value" in s) value(s.value)
        if (s.kind === "block") block(s)
        else if (s.kind === "if") {
            block(s.then)
            if (s.otherwise !== null) block(s.otherwise)
        } else if (s.kind === "while" || s.kind === "for") block(s.body)
        else if (s.kind === "switch") for (const c of s.cases) for (const inner of c.body.statements) statement(inner)
    }
    const block = (b: Block): void => {
        found.push(b)
        b.statements.forEach(statement)
    }
    for (const b of [...program.functions.map((f) => f.body), ...program.tests.map((t) => t.body)]) if (b !== null) block(b)
    return found
}

/** Gives everything that the program names itself a longer name. */
function renamed(source: string): string {
    const provided = new Set<string>(["main", "kind", "result", "own", "mut", "of", "requires", "ensures", "throws", "test", "Math", "Map", "length", "size", "get", "clone", "abs", "min", "max"])
    const add = (text: string) => { for (const word of text.match(/[A-Za-z_]\w*/g) ?? []) provided.add(word) }
    // Taken from the source, so that a new built-in name cannot be forgotten.
    add(readFileSync(join(root, "src/check/builtins.ts"), "utf8").replace(/\/\*\*?[^]*?\*\/|\/\/.*/g, ""))
    for (const list of [builtins.builtInTypes.keys(), builtins.functions.keys(), builtins.specialFunctions]) for (const name of list) provided.add(name)
    for (const type of ["int", "float", "boolean", "string", "void", "int8", "int16", "int32", "int64", "uint8", "uint16", "uint32", "uint64", "float32", "float64", "Pointer"]) provided.add(type)
    const names = lex(source, "main.loha").tokens.filter((t) => t.kind === "name" && !provided.has(t.text))
    return insert(source, names.map((t) => [t.span.end, "Qz"]))
}

/** Lines and columns are part of the code, for messages. The new names move the columns. */
const withoutPlaces = (text: string) => text.replaceAll("Qz", "").replace(/main\.loha:\d+(:\d+)?/g, "")

describe("other names", () => {
    for (const [name, source] of programs) {
        test(name, () => {
            const other = renamed(source)
            expect(other.match(/Qz/g)!.length).toBeGreaterThan(2)
            expect(withoutPlaces(rust(other))).toBe(withoutPlaces(rust(source)))
        })
    }
})

/** Puts the body of every block in one more block. */
function deeper(source: string): string {
    return insert(source, blocks(parsed(source)).flatMap((b): Insert[] => [[b.span.start + (b.unsafe ? source.slice(b.span.start).indexOf("{") : 0), "{ "], [b.span.end, " }"]]))
}

/** Stores what is printed, and simple results, in a variable first. */
function stored(source: string): string {
    const program = parsed(source)
    const inserts: Insert[] = []
    let count = 0
    const first = (s: Statement, e: Expression, type: string) => {
        const name = `stored${count++}`
        inserts.push([s.span.start, `const ${name}${type} = ${source.slice(e.span.start, e.span.end)}; `], [e.span.start, `${name} /* `], [e.span.end, " */"])
    }
    for (const b of blocks(program)) {
        for (const s of b.statements) {
            if (s.kind !== "expression" || s.value.kind !== "call" || s.value.callee.kind !== "name" || s.value.callee.name !== "print") continue
            first(s, s.value.arguments[0]!, "")
        }
    }
    for (const f of program.functions) {
        const { result } = f
        if (f.body === null || result.kind !== "name" || !["int", "float", "boolean", "string", "uint8"].includes(result.name)) continue
        for (const b of blocks({ ...program, functions: [f], tests: [] })) for (const s of b.statements) if (s.kind === "return" && s.value !== null) first(s, s.value, `: ${result.name}`)
    }
    return insert(source, inserts)
}

for (const [title, change] of [["one more block", deeper], ["a value in a variable first", stored]] as const) {
    describe(title, () => {
        for (const [name, source] of programs) {
            test.concurrent(name, async () => {
                const other = change(source)
                expect(other).not.toBe(source)
                rust(other)
                if (!alone(name)) return
                const id = name.replace(/\W/g, "-")
                const [a, b] = await Promise.all([execute(`same-${id}`, source), execute(`same-${id}-${title.replace(/ /g, "-")}`, other)])
                const place = (text: string) => text.split("\n")[0]
                expect({ ...b, err: place(b.err) }).toEqual({ ...a, err: place(a.err) })
            }, 60_000)
        }
    })
}

describe("twice the code takes at most 2.5 times as long", () => {
    const times = (n: number, make: (i: number) => string) => Array.from({ length: n }, (_, i) => make(i)).join("\n")
    const shapes: [string, number, (n: number) => string][] = [
        ["functions", 400, (n) => `type P = { a: int; l: int[] };\nfunction f0(n: int, p: mut P): int { return n; }\n${times(n, (i) => `function f${i + 1}(n: int, p: mut P): int { let s = n; for (const i of range(0, 3)) { s += p.l[0] + i; p.a = s; } if (s > 10) { p.l.push(s); } return f${i}(s, mut p); }`)}\n${main("let p: P = { a: 1, l: [1] }; print(f1(1, mut p));")}`],
        ["types", 1500, (n) => `type T0 = { a: int };\n${times(n, (i) => `type T${i + 1} = { a: T${i}; b: int[] };`)}\nfunction f(t: T${n}): int { return t.b.length; }\n${main("print(1);")}`],
        ["statements", 1500, (n) => main(`let l = [1];\n${times(n, (i) => `const a${i} = l[0]; l.push(a${i});`)}`)],
        ["views", 700, (n) => main(`let l = [[1]];\n${times(n, (i) => `const a${i} = l[0]; print(a${i}.length);`)}\nl.push([2]);`)],
        ["changes under many views", 500, (n) => main(`let l = [[1]]; let k = [1];\n${times(n, (i) => `const a${i} = l[0]; print(a${i}.length); k.push(1);`)}`)],
        ["conditions", 1500, (n) => main(`let x: int | null = 1;\n${times(n, (i) => `if (x !== null && x > ${i}) { x += 1; } else { x = ${i}; }`)}`)],
        ["cases", 4000, (n) => main(`switch (3) {\n${times(n, (i) => `case ${i}: print(${i}); break;`)}\ndefault: }`)],
        ["parts of a union", 500, (n) => `type U =\n${times(n, (i) => `| { kind: "k${i}"; a: int; b${i}: int }`)};\nfunction f(u: U): int { switch (u.kind) {\n${times(n, (i) => `case "k${i}": return u.b${i};`)}\n} }\n${main('print(f({ kind: "k0", a: 1, b0: 2 }));')}`],
        ["items", 15000, (n) => main(`const l = [${times(n, () => "1,")}]; print(l.length);`)],
        ["pieces of text", 8000, (n) => main(`const a = 1; const t = \`${times(n, () => "x${a}")}\`; print(t);`)],
        ["comments", 40000, (n) => main(times(n, (i) => `// ${i}`))],
    ]
    /** The fastest of a few, because anything else on the computer only makes it slower. */
    const fastest = (source: string) => {
        let best = Infinity
        for (let i = 0; i < 4; i++) {
            const start = performance.now()
            rust(source)
            best = Math.min(best, performance.now() - start)
        }
        return best
    }
    for (const [name, n, make] of shapes) {
        test(name, () => {
            let best = Infinity
            // Below 10 ms, the clock and the memory of Bun decide more than the compiler.
            for (let i = 0; i < 3 && best > 2.5; i++) best = Math.min(best, fastest(make(2 * n)) / Math.max(10, fastest(make(n))))
            expect(best).toBeLessThan(2.5)
        }, 60_000)
    }
})
