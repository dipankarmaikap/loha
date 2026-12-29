import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { compile } from "../src/compiler/compile"
import { explanations } from "../src/diagnostics/codes"
import { format } from "../src/format/format"
import { lex } from "../src/syntax/lexer"

const root = join(import.meta.dir, "..")
const read = (path: string) => readFileSync(join(root, path), "utf8").replaceAll("\r\n", "\n")
const programs = ["examples", "bench", "tests"].flatMap((folder) => [...new Bun.Glob(`${folder}/**/*.loha`).scanSync(root)]).map((path) => ({ path, source: read(path) }))

function formatted(source: string): string {
    const result = format(source, "main.loha")
    if (!result.ok) throw new Error(result.diagnostics.map((d) => `${d.code} ${d.message} (line ${d.span.line})`).join("; "))
    return result.text
}

function rust(source: string): string {
    const result = compile("main.loha", (path) => (path === "main.loha" ? source : null), { checked: false, test: true })
    // Without line numbers, which move with the text.
    return (result.rust ?? result.diagnostics.map((d) => d.code).join()).replace(/\d+/g, "0")
}

test("the examples already have the style", () => {
    const own = programs.filter((p) => p.path.startsWith("examples"))
    expect(own.length).toBeGreaterThan(5)
    for (const { path, source } of own) expect({ path, text: formatted(source) }).toEqual({ path, text: source })
})

for (const name of ["docs/GUIDE.md", "README.md", "SPEC.md"]) {
    test(`${name} has the style`, () => {
        for (const [, code] of read(name).matchAll(/```ts[^\n]*\n([^]*?)\n```/g)) {
            // Loose statements are not a file, and neither is the code that shows a syntax error.
            const result = format(`${code}\n`, name)
            if (result.ok) expect(result.text).toBe(`${code}\n`)
        }
    })
}

test("formatting twice changes nothing, and the Rust code stays the same", () => {
    const examples = Object.values(explanations).flatMap((e) => [e.bad, e.good]).filter((code) => code !== null)
    for (const source of [...programs.map((p) => p.source), ...examples]) {
        const result = format(source, "main.loha")
        if (!result.ok) continue
        expect(formatted(result.text)).toBe(result.text)
        expect(rust(result.text)).toBe(rust(source))
    }
})

/** The same tokens with other spaces, line breaks and comments between them. */
function scatter(source: string, random: () => number): string {
    const { tokens } = lex(source, "main.loha")
    let out = ""
    let templates = 0
    let end = 0
    for (const token of tokens) {
        if (templates > 0) out += source.slice(end, token.span.start)
        else {
            const n = random()
            out += n < 0.5 ? " " : n < 0.8 ? "\n" : n < 0.87 ? "\n\n\n  " : n < 0.91 ? " // a  \n" : n < 0.94 ? "\n// b\n" : n < 0.97 ? " /* c */ " : "\n/**\n * d\n   */\n"
        }
        out += source.slice(token.span.start, token.span.end)
        if (token.kind === "templateStart") templates++
        if (token.kind === "templateEnd") templates--
        end = token.span.end
    }
    return out
}

test("any spaces, line breaks and comments", () => {
    let seed = 7
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (const { path, source } of programs) {
        for (let round = 0; round < 20; round++) {
            const once = formatted(scatter(source, random))
            const twice = formatted(once)
            if (once !== twice) throw new Error(`${path} changes when it is formatted again:\n${difference(once, twice)}`)
            expect(once).not.toMatch(/[ \t]\n|\n\n\n/)
        }
    }
}, 60_000)

function difference(a: string, b: string): string {
    const [x, y] = [a.split("\n"), b.split("\n")]
    const at = x.findIndex((line, i) => line !== y[i])
    return `${x.slice(at - 3, at + 3).join("\n")}\n---\n${y.slice(at - 3, at + 3).join("\n")}`
}

const cases: [name: string, before: string, after: string][] = [
    ["blocks and statements", "function main():void{let a=1;if(a>0){a+=1;}else if(a<0){a=-a;}else{}}", `function main(): void {
  let a = 1;
  if (a > 0) {
    a += 1;
  } else if (a < 0) {
    a = -a;
  } else {}
}
`],
    ["quotes", `const a = 'it\\'s "x"';`, `const a = "it's \\"x\\"";\n`],
    ["the end of a list", "const a = [\n1, 2,\n3];\nconst b = [1, 2,];\ntype T = {\na: int, b: Map<string, int[]>\n};", `const a = [
  1, 2,
  3,
];
const b = [1, 2];
type T = {
  a: int; b: Map<string, int[]>;
};
`],
    ["types inside each other", "type A=Map<string,Map<string,int>>;type F=(a:mut int[],b:own A)=>void throws(E|G);", `type A = Map<string, Map<string, int>>;
type F = (a: mut int[], b: own A) => void throws (E | G);
`],
    ["signs", "const a = - -1 - -2;\nconst b = !(1<2) && ~3 === (-4);", "const a = - -1 - -2;\nconst b = !(1 < 2) && ~3 === (-4);\n"],
    ["functions stand apart", "// first\nfunction a(): void {}\n// about b\nfunction b(): void {}\nconst c = 1;", "// first\nfunction a(): void {}\n\n// about b\nfunction b(): void {}\n\nconst c = 1;\n"],
    ["promises", "function f(a: int): int requires a>0 ensures (result)>0 { return a; }", "function f(a: int): int\n  requires a > 0\n  ensures (result) > 0\n{\n  return a;\n}\n"],
    ["switch", "function f(a: int): int { switch(a){case 1:case 2:return 1;\n// other\ndefault:return 2;} }", `function f(a: int): int {
  switch (a) {
    case 1:
    case 2:
      return 1;
    // other
    default:
      return 2;
  }
}
`],
    ["semicolons after catch", "function f(): void { const a = g() catch(e) { return; }\ng() catch(e) { return; }; }", `function f(): void {
  const a = g() catch (e) {
    return;
  };
  g() catch (e) {
    return;
  }
}
`],
    ["names that are words elsewhere", "function of(throws: int): int { return of(throws)+x.delete(1)+x.own(2)[0]; }", "function of(throws: int): int {\n  return of(throws) + x.delete(1) + x.own(2)[0];\n}\n"],
    ["backtick text stays", "const a=`x  ${ b+1 }\n   y`;", "const a = `x  ${ b+1 }\n   y`;\n"],
    ["comments in one column", "const a = 1; // a\nconst long = 1;// b\n\nconst c = 1;   // c", "const a = 1;    // a\nconst long = 1; // b\n\nconst c = 1; // c\n"],
    ["long statements", "function f(): boolean {\nreturn a &&\nb(1,\n2) ||\nc;\n}", "function f(): boolean {\n  return a &&\n    b(1,\n      2) ||\n    c;\n}\n"],
    ["nothing", "", ""],
    ["only a comment", "\n\n// hi", "// hi\n"],
]

for (const [name, before, after] of cases) {
    test(`style: ${name}`, () => {
        expect(formatted(before)).toBe(after)
        expect(formatted(after)).toBe(after)
    })
}

test("line endings stay, and code with mistakes is refused", () => {
    expect(formatted("const a=1;\r\nconst b=`x\r\ny`;\r\n")).toBe("const a = 1;\r\nconst b = `x\r\ny`;\r\n")
    expect(format("const a = ;", "main.loha").ok).toBe(false)
})
