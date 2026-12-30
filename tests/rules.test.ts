/**
 * One small program for each condition in the checker that could be turned off
 * without any other test noticing. Found with `bun tests/mutate.ts`.
 */
import { describe, expect, test } from "bun:test"
import { analyze, compile } from "../src/compiler/compile"
import { codes, execute, files, main } from "./helpers"

const declarations = `
    type P = { name: string; n: int; items: string[] };
    type Bad = { kind: "bad"; n: int };
    type H = { f: (n: int) => int; l: int[] };
    function twice(n: int): int { return n * 2; }
    function next(n: mut int): int { n += 1; return n - 1; }
    function yes(): boolean { return true; }
    function make(name: string): P { return { name, n: 1, items: ["i"] }; }
    function many(): P[] { return [make("x"), make("y")]; }
    function pass(u: own P): P[] { return [own u]; }
    function eat(u: own P): void { print(u.name); }
    function add(t: mut P, u: P): void { t.n += u.n; }
    function may(t: mut P): int throws Bad { t.n += 1; if (t.n > 5) { throw { kind: "bad", n: t.n }; } return t.n; }
    type U = { kind: "a"; n: int; l: string[] } | { kind: "b"; n: int; l: string[] };
    function flag(p: mut P | null, b: boolean): void { if (b) { p = null; } }
    function keep(u: own P, v: P): void { print(u.n + v.n); }
    function set(n: mut int, s: string[]): void { n = s.length; }
    function both(u: P, n: int): void { print(u.n + n); }
`
const wrong = (body: string) => analyze("main.loha", files(`${declarations}${main(body)}`)).diagnostics

/** What is tested, the errors it gives, and the code inside \`main\`. */
type Case = [string, string[], string]

describe("ownership", () => {
    const cases: Case[] = [
        ["a view that is set in a default", ["L0305"], "const a = [[1]]; let b = [[2]]; let at = a[0]; switch (twice(1)) { case 1: break; default: at = b[0]; } b.push([3]); print(at.length);"],
        ["a view inside a catch block", ["L0305"], 'let b = [[2]]; const n = parseInt("x") catch (e) { const v = b[0]; b.push([1]); print(v.length); return; }; print(n);'],
        ["nothing is wrong in code that never runs", [], 'let p = make("a"); exit(0); add(mut p, p); eat(own p); print(p.name);'],
        ["+= with something that changes the same variable", ["L0306"], "let n = 1; n += next(mut n); print(n);"],
        ["after a loop that never starts", ["L0301"], "const a = [1]; while (false) { print(1); } const b = a; print(b.length); print(a.length);"],
        ["after a loop that never ends", [], "const a = [1]; while (true) { print(1); } const b = a; print(b.length); print(a.length);"],
        ["calling a function in an object that was given away", ["L0301"], "const h: H = { f: twice, l: [1] }; const k = h; print(k.f(1)); print(h.f(1));"],
        ["giving something away on the way to a field", ["L0301"], 'const p = make("a"); print(pass(own p)[0].name); print(p.name);'],
        ["a change inside a catch, next to a view", ["L0306"], 'let p = make("a"); both(p, may(mut p) catch 0);'],
        ["a view next to a catch without a change", [], 'let p = make("a"); let q = make("b"); both(p, may(mut q) catch 0);'],
        ["an object that is changed and read in one call", ["L0306"], 'let p = make("a"); add(mut p, p);'],
        ["an object that is changed next to a copy of it", [], 'let p = make("a"); add(mut p, p.clone());'],
        ["giving away and reading in one call has one error", ["L0301"], 'const p = make("a"); keep(own p, p);'],
        ["two fields of one object", [], 'let p = make("a"); set(mut p.n, p.items);'],
        ["an object that is changed next to a check of it", [], 'let l = [make("a")]; let p: P | null = make("b"); flag(mut p, p === null); print(l.length);'],
        ["text of an object that changes before the text is used", ["L0306"], 'let p = make("a"); print(p.name.startsWith(`${may(mut p) catch 0}`));'],
        ["two fields that every part of a union has", ["L0306"], 'let u: U = { kind: "a", n: 1, l: ["a"] }; if (yes()) { u = { kind: "b", n: 2, l: [] }; } set(mut u.n, u.l);'],
        ["two fields of two items, which can be the same item", ["L0306"], 'let l = many(); set(mut l[0].n, l[1].items);'],
    ]
    for (const [name, wanted, body] of cases) test(name, () => expect(wrong(body).map((d) => d.code)).toEqual(wanted as never))

    test("a returned value is checked like any other", () => {
        expect(codes(`function f(a: own int[]): int { const b = a; print(b.length); return a.length; }\n${main("print(f([1]));")}`)).toEqual(["L0301"])
    })
    test("the error says what happened, and where it happened first", () => {
        const [moved] = wrong('const p = make("a"); eat(own p); print(p.name);')
        expect(moved!.related!.map((r) => r.label)).toEqual(["moved here"])
        const [repeated] = wrong('const p = make("a"); for (const i of range(0, 2)) { print(i); eat(own p); }')
        expect(repeated!.related!.map((r) => r.label)).toEqual(["moved here, the last time through the loop"])
        const [gone] = wrong('const l = [make("z")]; let at = l[0]; for (const u of many()) { at = u; } print(at.name);')
        expect(gone!.message).toBe("`at` looks at an item of a list that is gone")
        const [ended] = wrong('const l = [make("a")]; let at = l[0]; { const q = [make("b")]; at = q[0]; } print(at.name);')
        expect(ended!.message).toBe("`at` looks at `q`, which no longer exists")
        const [first] = wrong("let l = [[1]];\nconst v = l[0];\nl.push([2]);\nl.push([3]);\nprint(v.length);")
        expect(first!.span.line - first!.related![0]!.span.line).toBe(2)
    })
})

/** A program, and for each mistake everything it says: code, message, fix and labels. */
type Said = [string, string[]]
function says(cases: Said[], before = ""): void {
    for (const [source, wanted] of cases) {
        test(source, () => {
            const whole = before + (source.includes("function main") ? source : `${source}\nfunction main(): void { }`)
            const other = "export function area(): int { return 1; } function hidden(): void { }"
            const { diagnostics } = analyze("main.loha", files(whole, { "other.loha": other }))
            expect(diagnostics.map((d) => [`${d.code} ${d.message}`, d.fix, ...d.related.map((r) => r.label)].filter((part) => part !== null).join(" | "))).toEqual(wanted)
        })
    }
}

describe("names and types", () => {
    test("only lists of values that can be compared have includes and indexOf", () => {
        const search = (list: string) => codes(`function f(n: int): int { return n; }\n${main(`const l: ${list}; print(l.includes(l[0]));`)}`)
        expect(search("int[] = [1]")).toEqual([])
        expect(search("(int | null)[] = [1]")).toEqual(["L0417"])
        expect(search("((n: int) => int)[] = [f]")).toEqual(["L0417"])
        expect(search("int[][] = [[1]]")).toEqual(["L0417"])
    })
    says([
        ['import { aree } from "./other";', ['L0502 `./other` has nothing named `aree` | did you mean `area`?']],
        ['import { hidden } from "./other";', ['L0502 `hidden` is not exported | write `export` in front of it | declared here']],
        ['import { area } from "./missing";', ['L0501 there is no file `missing.loha` | check the name and the folder']],
        ['function print(a: int): void { }', ['L0402 `print` is built into Loha | choose another name']],
        ['type A = A;', ['L0422 `A` is defined as itself']],
        ['type A = B[]; type B = A[];', ['L0422 `A` is defined as itself']],
        ['type S = { kind: "a" } | { kind: "b" }; function main(): void { const s: S = 5; }', ['L0403 expected `S` but this is `int`']],
        ['type C = "r" | "g"; function main(): void { const s: C = 5; }', ['L0403 expected `C` but this is `int`']],
        ['type A = { n: int; n: string };', ['L0402 field `n` is already declared | choose another name']],
        ['type B = { c: "r"; n: int }; function main(): void { const b: B = { c: "r", n: 1 }; print(b.n); print(b.c); }', []],
        ['type B = { kind: int }; function main(): void { const b: B = { kind: 1 }; print(b.kind); }', []],
        ['type M = { kind: "a"; n: int } | null; type U = M | { kind: "b"; n: int }; function main(): void { let u: U = null; u = { kind: "b", n: 1 }; print(u.n); }', []],
        ['type U = { kind: "a" } | Missing;', ['L0414 there is no type `Missing`']],
        ['type U = int | string;', ['L0416 these types cannot be combined | a union is one type with `null`, objects with a `kind`, or a choice of texts']],
        ['type A = { n: int }; type B = { s: int }; type U = A | B;', ['L0416 `A` has no `kind`, so it cannot be told apart | add a field such as `kind: "circle"` to each object type']],
        ['type A = { kind: "x" }; type B = { kind: "x" }; type U = A | B;', ['L0416 two parts of this union have the kind "x" | give each one a different `kind`']],
        ['function f(a: int<string>): void { }', ['L0414 `int` does not take types in `<>`']],
        ['function f(a: Map<int>): void { }', ['L0414 `Map` needs to know what it contains | write `Map<string, int>`']],
        ['function f(a: Map): void { }', ['L0414 `Map` needs to know what it contains | write `Map<string, int>`']],
        ['function f(a: Pointer): void { }', ['L0414 `Pointer` needs to know what it contains | write `Pointer<uint8>`']],
        ['function f(a: Array): void { }', ['L0414 `Array` needs to know what it contains | write `int[]`']],
        ['function f(a: Array<int>): void { }', ['L0206 `Array<...>` is not in Loha | write `int[]`']],
        ['function f(a: Map<float, int>): void { }', ['L0414 `float` cannot be the key of a `Map` | use `string`, a whole number, or a choice of texts']],
        ['function f(a: Map<int, int | null>): void { }', ['L0414 the values of a `Map` cannot be `null` | leave the key out instead']],
        ['function f(a: void): void { }', ['L0403 a parameter cannot be `void` | `void` is only for functions that return nothing']],
        ['function g(): void { } function f(a: g): void { }', ['L0414 `g` is a function, not a type | declared here']],
        ['function f(a: bigint): void { }', ['L0206 `bigint` is not in Loha | use `int`, which has 64 bits']],
        ['function f(a: any): void { }', ['L0206 `any` is not in Loha | use the exact type']],
        ['function f(a: strin): void { }', ['L0414 there is no type `strin` | did you mean `string`?']],
        ['function f(a: Zebra): void { }', ['L0414 there is no type `Zebra`']],
        ['type A = { b: B }; type B = { a: A };', ['L0422 `A` contains itself, so it would never end | use `A | null` or `A[]` for the field', 'L0422 `B` contains itself, so it would never end | use `B | null` or `B[]` for the field']],
        ['type A = { a: A | null };', []],
        ['function f(a: null): void { }', ['L0416 `null` alone is not a type | write `type | null`']],
        ['function f(a: { n: int }): void { }', ['L0421 an object type needs a name | declare it with `type Name = { ... };` and use the name here']],
        ['type E = { n: int }; function f(): void throws E { }', ['L0705 `E` cannot be thrown | an error is an object type with a fixed `kind`, such as `{ kind: "missing"; name: string }`']],
    ])
    test("several types that contain each other", async () => {
        const source = `
            type A = { n: int; b: B | null }; type B = { c: C | null; n: int }; type C = { a: A[]; n: int }; type D = { a: A; e: E | null }; type E = { n: int };
            type X = { y: Y[] }; type Y = { x: Map<int, X> };
            function deep(a: A): int { let sum = a.n; const b = a.b; if (b !== null) { const c = b.c; if (c !== null) { for (const x of c.a) { sum += deep(x); } } } return sum; }
            function main(): void {
                let a: A = { n: 1, b: null };
                for (const i of range(0, 3)) { a = { n: i, b: { n: 0, c: { n: 0, a: [own a] } } }; }
                const d: D = { a: a.clone(), e: { n: 5 } };
                print(deep(d.a));
                const x: X = { y: [{ x: new Map<int, X>() }] };
                print(x.y.length);
            }`
        expect(await execute("circles", source)).toEqual({ out: "4\n1\n", err: "", code: 0 })
    })
    test("only types in a circle are kept in a box", () => {
        const { rust } = compile("main.loha", files(`type A = { b: B | null }; type B = { c: C | null }; type C = { a: A | null; e: E | null }; type E = { n: int }; ${main("const a: A = { b: null }; const e: E = { n: 1 }; const c: C = { a: own a, e: own e }; print(c.e === null);")}`), { checked: true })
        expect(rust!.match(/struct T\d+_\w+ \{.*\}/g)!.map((s) => s.replace(/T\d+_/g, "").replace(/^struct /, "")).toSorted()).toEqual([
            "A { f_b: rt::Deep<Option<Box<B>>> }", "B { f_c: rt::Deep<Option<Box<C>>> }", "C { f_a: rt::Deep<Option<Box<A>>>, f_e: Option<E> }", "E { f_n: i64 }",
        ])
    })
    test("an object that C can see has the layout of C", () => {
        const { rust } = compile("main.loha", files(`type A = { n: int32 }; type B = { n: int32 }; extern function look(a: Pointer<A>): int32; function give(p: Pointer<B>): void { } ${main("let a: A = { n: 1 }; let b: B = { n: 2 }; unsafe { print(look(pointerTo(mut a))); give(pointerTo(mut b)); }")}`), { checked: true })
        expect(rust!.match(/#\[repr\(C\)\]\n(#.*\n)?struct T\d+_\w/g)).toHaveLength(2)
    })
})
