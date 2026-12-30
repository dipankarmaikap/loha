import { expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { execute, lines, main } from "./helpers"

const slow = 60_000
const examples = join(import.meta.dir, "..", "examples")

for (const file of readdirSync(examples).filter((f) => f.endsWith(".loha"))) {
    test.concurrent(`example ${file}`, async () => {
        const wanted = readFileSync(join(examples, file.replace(".loha", ".out")), "utf8").replaceAll("\r\n", "\n")
        expect(await execute(`example-${file}`, readFileSync(join(examples, file), "utf8"))).toEqual({ out: wanted, err: "", code: 0 })
    }, slow)
}

test.concurrent("numbers", async () => {
    expect(await lines("numbers", `
        print(5 / 2); print(-5 / 2); print(-5 % 3); print(5.0 / 2);
        print(2 + 3 * 4 - 1); print((2 + 3) * 4);
        print(6 & 3 | 8); print(6 ^ 3); print(~5); print(1 << 40); print(-16 >> 2);
        print(0xff); print(0b101); print(1_000_000); print(1.5e3); print(0.1 + 0.2);
        print(int(2.9)); print(int(-2.9)); print(float(7) / 2); print(uint8(200)); print(int(uint8(200)) + 100);
        let zero = 0.0; print(1.0 / zero); print(-1.0 / zero); print(zero / zero); print(1.0);
        let small: float32 = 0.1; print(small); print(1 < 2 === true); print(-9223372036854775808);
    `)).toEqual([
        "2", "-2", "-2", "2.5", "13", "20", "10", "5", "-6", "1099511627776", "-4",
        "255", "5", "1000000", "1500", "0.30000000000000004",
        "2", "-2", "3.5", "200", "300", "Infinity", "-Infinity", "NaN", "1", "0.1", "true", "-9223372036854775808",
    ])
}, slow)

test.concurrent("text", async () => {
    expect(await lines("text", `
        let s = "a"; const before = s; s += s; s += \`[\${s}]\`; s += before + NAME;
        print(s); print(before); print(same(s, s)); print("a" < "b"); print(s === "a"); print(NAME === "Zoë");
        print("quote \\" slash \\\\ tab\\tend {} \${x}"); print(\`{\${1 + 1}} {{é}} \\\` \\\${\`); print('\\u{1F600} \\uD83D\\uDE00');
        let t = same("x", "x"); t = t; print(\`\${t} \${1.5} \${"in" + \`\${"n"}er\`}\`);
    `, 'const NAME = "Zo" + "ë";\nfunction same(a: string, b: string): string { if (a === b) { return a; } return b; }')).toEqual([
        "aa[aa]aZoë", "a", "aa[aa]aZoë", "true", "false", "true",
        'quote " slash \\ tab\tend {} ${x}', "{2} {{é}} ` ${", "😀 😀", "x 1.5 inner",
    ])
}, slow)

test.concurrent("control flow, and names that are special in Rust", async () => {
    expect(await lines("flow", `
        let fn = 0;
        for (const match of range(0, 10)) {
            if (match === 2) { continue; }
            if (match === 5) { break; }
            const loop = match * 2; fn += loop;
        }
        print(fn);
        for (const i of range(3, 0)) { print(i); }
        { let fn = "inner"; print(fn); }
        print(self(5)); print(rt() && nothing());
    `, `
        function self(impl: int): int { if (impl <= 1) { return 1; } return impl * self(impl - 1); }
        function rt(): boolean { print("rt"); return false; }
        function nothing(): boolean { print("not called"); return true; }
    `)).toEqual(["16", "inner", "120", "rt", "false"])
}, slow)

test.concurrent("every operator and conversion on every number type is valid Rust", async () => {
    const ints = [8, 16, 32, 64].flatMap((b) => [`int${b}`, `uint${b}`])
    const floats = ["float32", "float64"]
    const all = [...ints, ...floats]
    const source = all.map((t) => `
        function f_${t}(a: ${t}, b: ${t}): ${t} {
            let x: ${t} = a + b * a - b / a % b; x += 1; x -= 1; x *= 2; x /= 2;
            ${ints.includes(t) ? "x = a & b | a ^ ~b << 1 >> 1; x <<= 1;" : ""}
            ${t.startsWith("uint") ? "" : "x = -x; x = -1;"}
            if (a === b || a !== b && a < b || a > b || a <= b || a >= b) { print(\`\${a}\`); }
            ${all.map((u) => `print(${u}(a));`).join(" ")}
            return x;
        }`).join("\n")
    const calls = all.map((t) => `f_${t}(5, 3);`).join("\n")
    // Unsigned types cannot hold every step above, so this only has to compile and run in wrapping mode.
    expect((await execute("every-type", `${source}\n${main(calls)}`, "release")).code).toBe(0)
    await execute("every-type", `${source}\n${main("")}`)
}, slow)

const stops: [string, string, string][] = [
    ["L0601", "let a = 9223372036854775807; a += 1;", "-9223372036854775808"],
    ["L0601", "let a: uint8 = 0; a -= 1;", "255"],
    ["L0601", "let a: int8 = -128; a = -a;", "-128"],
    ["L0601", "let b = -1; let a = -9223372036854775808; a = a / b;", "-9223372036854775808"],
    ["L0603", "let b = 64; let a = 1; a = a << b;", "1"],
    ["L0604", "let b = 300; let a = uint8(b);", "44"],
    ["L0604", "let b = 1e30; let a = int(b);", "9223372036854775807"],
]
stops.forEach(([code, body, wrapped], i) => {
    test.concurrent(`${code}: ${body}`, async () => {
        const source = main(`${body}\nprint(a);`)
        const checked = await execute(`stop-${i}`, source)
        expect(checked.code).toBe(1)
        expect(checked.out).toBe("")
        expect(checked.err).toStartWith(`error ${code}: `)
        expect(checked.err).toContain("main.loha:2:")
        expect(await execute(`stop-${i}`, source, "release")).toEqual({ out: `${wrapped}\n`, err: "", code: 0 })
    }, slow)
})

test.concurrent("division by zero stops in every mode", async () => {
    const source = main("let a = 0;\nprint(1 / a);")
    for (const mode of ["run", "release"] as const) {
        const result = await execute("zero", source, mode)
        expect(result.code).toBe(1)
        expect(result.err).toStartWith("error L0602: ")
        expect(result.err).toContain("main.loha:3:7")
    }
}, slow)

test("a decimal exactly between two short ones prints as in TypeScript", async () => {
    // Found by the nightly run on December 30, 2026. Rust rounds these up, TypeScript to the even digit.
    const values = [204637027.587890625, 1125899906842624.125, 1125899906842623.875, 2 ** -24, 2 ** -25, 2 ** 60, 2 ** 70, 2 ** 77 * 3, 5e-324, 1.7976931348623157e308, 0.1 + 0.2, 1 / 3, 9007199254740993, 4.5, 0.5, 1e21, 123456789012345680000]
    // Every value with a few bits after the point, near where 16 and 17 digits meet.
    for (let i = 0; i < 400; i++) values.push((2 ** (20 + (i % 34)) + ((i * 7919) % 4096)) + (2 * i + 1) / 2 ** (1 + (i % 25)))
    const all = [...values, ...values.map((v) => -v)]
    const result = await execute("ties", main("while (true) { const line = readLine(); if (line === null) { return; } print(parseFloat(line) catch 0.0); }"), "run", true, { input: all.map((v) => v.toExponential(20)).join("\n") })
    expect(result.out.trimEnd().split("\n")).toEqual(all.map(String))
}, 60_000)
