import { describe, expect, test } from "bun:test"
import { explanations } from "../src/diagnostics/codes"
import { formatDiagnostic, toJson } from "../src/diagnostics/format"
import { analyze } from "../src/compiler/compile"
import { codes, files, main } from "./helpers"

describe("every explained error", () => {
    for (const [code, e] of Object.entries(explanations)) {
        const { bad, good } = e
        if (bad !== null) test(`${code}: the wrong example gives exactly this error`, () => expect(codes(bad)).toEqual([code]))
        if (good !== null) test(`${code}: the right example compiles`, () => expect(codes(good)).toEqual([]))
    }
})

describe("TypeScript habits get their own error", () => {
    const cases: [string, string][] = [
        ["let f = (a) => a;", "L0206"],
        ["let a = new Date();", "L0206"],
        ["let a = 1 ?? 2;", "L0206"],
        ["let a = 2 ** 3;", "L0206"],
        ["let a = 8 >>> 1;", "L0206"],
        ["let a = 1 as float;", "L0206"],
        ["let a = 1, b = 2;", "L0206"],
        ["let a: any = 1;", "L0206"],
        ["let a: bool = true;", "L0414"],
        ["for (const k in 5) { }", "L0205"],
        ["do { } while (true);", "L0205"],
        ["for (let i of range(0, 3)) { }", "L0409"],
        ["let a = 1; ++a;", "L0204"],
        ["let a = typeof 1;", "L0206"],
        ["let a = String(1);", "L0206"],
        ["if (1 != 2) { }", "L0203"],
        ["let a = 010;", "L0105"],
        ["function inner(): void { }", "L0206"],
        ["let a = null;", "L0421"],
        ["let a = [1]; a.forEach(print);", "L0206"],
        ["let a = [1]; a.push(...a);", "L0206"],
        ["try { print(1); } catch (e) { }", "L0206"],
        ["let a = new Date();", "L0206"],
        ["let a = Number(1);", "L0206"],
        ['print("a".charAt(0));', "L0417"],
        ["let a = 1; if (a = 2) { }", "L0110"],
        ['print("a" + 1);', "L0403"],
        ["print(1 & 2 === 2);", "L0403"],
    ]
    for (const [body, code] of cases) test(body, () => expect(codes(main(body))).toEqual([code]))
})

test("one mistake gives one error", () => {
    expect(codes(main("let a: number = 1;\nlet b = a + 2;\nprint(b * 1.5);"))).toEqual(["L0201"])
    expect(codes(main("print(missing + 1);"))).toEqual(["L0401"])
})

test("separate mistakes are all reported", () => {
    expect(codes(main("let = 1;\nlet b = 2\nvar c = 3;\nif (true) print(1);"))).toEqual(["L0110", "L0111", "L0202", "L0112"])
})

test("habits from TypeScript get one clear error", () => {
    for (const arrow of ["(a, b) => a - b", "(a: int) => { return a; }", "() => 1", "a => a"]) {
        const body = `let l = [1]; sort(mut l, ${arrow});`
        expect({ arrow, codes: codes(main(body)) }).toEqual({ arrow, codes: ["L0206"] })
    }
    expect(codes(main('parseInt("1") catch { print("a"); }; print(1);'))).toEqual(["L0110"])
    expect(codes(main('parseInt("1") catch (e) { print(e.text); }'))).toEqual([])
})

test("a parameter cannot be changed, even if a function shares a name with another", () => {
    expect(codes(`function f(a: int): void { a = 2; }\n${main("f(1);")}`)).toEqual(["L0409"])
    expect(codes(`function f(a: int): void { }\nfunction f(a: string): void { print(a); }\n${main("f(1);")}`)).toEqual(["L0402"])
})

test("5 / 2 is never silently a decimal", () => {
    expect(codes(main("let a: float = 5 / 2;"))).toEqual(["L0404"])
    expect(codes(main("let a: float = 5.0 / 2;"))).toEqual([])
})

test("loops and returns", () => {
    const f = (body: string) => `function f(a: int): int { ${body} }\n${main("print(f(1));")}`
    expect(codes(f("while (true) { if (a > 0) { return 1; } }"))).toEqual([])
    expect(codes(f("while (true) { break; }"))).toEqual(["L0408"])
    expect(codes(f("while (true) { while (true) { break; } }"))).toEqual([])
    expect(codes(f("if (a > 0) { return 1; } else if (a < 0) { return 2; } else { return 3; }"))).toEqual([])
    expect(codes(f("if (a > 0) { return 1; } else if (a < 0) { return 2; }"))).toEqual(["L0408"])
})

test("number limits", () => {
    expect(codes(main("let a = -9223372036854775808;"))).toEqual([])
    expect(codes(main("let a = 9223372036854775808;"))).toEqual(["L0410"])
    expect(codes(main("let a = uint8(256);"))).toEqual(["L0410"])
    expect(codes(main("let a: uint8 = 255;\nif (a === 256) { }"))).toEqual(["L0410"])
    expect(codes(main("let a: float = 9007199254740993;"))).toEqual(["L0410"])
    expect(codes(`const A = 9223372036854775807 + 1;\n${main("print(A);")}`)).toEqual(["L0410"])
    expect(codes(`const A = 1 / 0;\n${main("print(A);")}`)).toEqual(["L0410"])
})

test("the text a person sees", () => {
    const source = main('  let a = 1;\n  let a = 2;')
    const { diagnostics, sources } = analyze("main.loha", files(source))
    const [d] = diagnostics
    expect(formatDiagnostic(d!, sources)).toBe(
        [
            "error L0402: `a` is already declared",
            "  main.loha:3   let a = 2;",
            "                    ^",
            "  main.loha:2   let a = 1;      <- declared here",
            "  fix: choose another name",
            "  learn more: loha explain L0402",
        ].join("\n"),
    )
    expect(toJson([d!])).toMatchObject({ ok: false, errors: [{ code: "L0402", line: 3, column: 7 }] })
})

test("broken input never crashes the compiler", () => {
    const source = `const A = 1;\nfunction f(a: int, b: string): int { for (const i of range(0, a)) { if (i > 2) { return i; } } return ~a; }\n${main('let s = `x${f(1, "q")}y`;\ns += "z";\nprint(s);')}`
    expect(codes(source)).toEqual([])
    for (let i = 0; i < source.length; i++) {
        codes(source.slice(0, i))
        codes(source.slice(i))
        codes(source.slice(0, i) + source.slice(i + 1))
        codes(`${source.slice(0, i)}}${source.slice(i)}`)
    }
})
