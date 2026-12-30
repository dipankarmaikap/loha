/**
 * Top-level constants are worked out by the compiler, everything else by the
 * program. Both must give what JavaScript gives, or refuse the same values.
 */
import { expect, test } from "bun:test"
import { codes, execute, main } from "./helpers"

const slow = 60_000
const numbers = { int: [64, true], uint8: [8, false], int8: [8, true], uint32: [32, false] } as const
const values: Record<keyof typeof numbers, bigint[]> = {
    int: [0n, 1n, -7n, 63n, 64n, 9223372036854775807n, -9223372036854775808n],
    uint8: [0n, 1n, 7n, 8n, 255n],
    int8: [0n, 7n, 8n, -1n, -128n, 127n],
    uint32: [0n, 31n, 32n, 4294967295n],
}
const whole: Record<string, (a: bigint, b: bigint) => bigint | null> = {
    "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b,
    "/": (a, b) => (b === 0n ? null : a / b), "%": (a, b) => (b === 0n ? null : a % b),
    "&": (a, b) => a & b, "|": (a, b) => a | b, "^": (a, b) => a ^ b,
}
const orders: Record<string, (a: never, b: never) => boolean> = { "===": (a, b) => a === b, "!==": (a, b) => a !== b, "<": (a, b) => a < b, ">": (a, b) => a > b, "<=": (a, b) => a <= b, ">=": (a, b) => a >= b }

/** The type of the parts, the parts, how they are put together, and the text of the result, or null when it is refused. */
interface Sum { type: string; parts: string[]; make: (parts: string[]) => string; wanted: string | null }
const sums: Sum[] = []
const pair = (type: string, a: string, operator: string, b: string, wanted: string | null) => sums.push({ type, parts: [a, b], make: ([x, y]) => `${x} ${operator} ${y}`, wanted })

for (const [type, [bits, signed]] of Object.entries(numbers) as [keyof typeof numbers, (typeof numbers)[keyof typeof numbers]][]) {
    const cut = (v: bigint) => (signed ? BigInt.asIntN(bits, v) : BigInt.asUintN(bits, v))
    const fits = (v: bigint | null) => (v === null || cut(v) !== v ? null : `${v}`)
    for (const a of values[type]) {
        for (const b of values[type]) {
            for (const [operator, work] of Object.entries(whole)) pair(type, `${a}`, operator, `${b}`, fits(work(a, b)))
            for (const [operator, work] of Object.entries(orders)) pair(type, `${a}`, operator, `${b}`, `${work(a as never, b as never)}`)
            const apart = b >= 0n && b < BigInt(bits)
            pair(type, `${a}`, "<<", `${b}`, apart ? `${cut(a << b)}` : null)
            pair(type, `${a}`, ">>", `${b}`, apart ? `${a >> b}` : null)
        }
        if (signed) sums.push({ type, parts: [`${a}`], make: ([x]) => `-(${x})`, wanted: fits(-a) })
        sums.push({ type, parts: [`${a}`], make: ([x]) => `~(${x})`, wanted: `${cut(~a)}` })
        for (const [to, [n, s]] of Object.entries(numbers)) {
            const v = s ? BigInt.asIntN(n, a) : BigInt.asUintN(n, a)
            sums.push({ type, parts: [`${a}`], make: ([x]) => `${to}(${x})`, wanted: v === a ? `${a}` : null })
        }
        if (type === "int") sums.push({ type, parts: [`${a}`], make: ([x]) => `float(${x})`, wanted: `${Number(a)}` })
    }
}
const decimals = [0, 0.1, -2.5, 3, 1e308]
const text = (v: number) => (Number.isInteger(v) && Math.abs(v) < 1e21 ? v.toFixed(1) : `${v}`.replace("e+", "e"))
for (const a of decimals) {
    for (const b of decimals) {
        const results: Record<string, number> = { "+": a + b, "-": a - b, "*": a * b, "/": a / b, "%": a % b }
        // While running, a decimal can be Infinity or NaN. Nobody means to write that as a constant.
        for (const [operator, v] of Object.entries(results)) pair("float", text(a), operator, text(b), Number.isFinite(v) ? `${v}` : null)
        for (const [operator, work] of Object.entries(orders)) pair("float", text(a), operator, text(b), `${work(a as never, b as never)}`)
    }
    sums.push({ type: "float", parts: [text(a)], make: ([x]) => `-(${x})`, wanted: `${-a}` })
    if (a < 1e18) sums.push({ type: "float", parts: [text(a)], make: ([x]) => `int(${x})`, wanted: `${Math.trunc(a) + 0}` })
}
for (const a of ["", "a", "ab", "b", "é", "\u{1F600}", "\uFFFD"]) {
    for (const b of ["", "a", "ab", "é", "\u{1F600}", "\uFFFD"]) {
        const order = Math.sign(Buffer.compare(Buffer.from(a), Buffer.from(b)))
        for (const [operator, work] of Object.entries(orders)) pair("string", JSON.stringify(a), operator, JSON.stringify(b), `${work(order as never, 0 as never)}`)
        pair("string", JSON.stringify(a), "+", JSON.stringify(b), a + b)
        sums.push({ type: "string", parts: [JSON.stringify(a), JSON.stringify(b)], make: ([x, y]) => `\`<\${${x}}-\${${y}}>\``, wanted: `<${a}-${b}>` })
    }
}
for (const a of [true, false]) {
    for (const b of [true, false]) {
        const results = { "&&": a && b, "||": a || b, "===": a === b, "!==": a !== b }
        for (const [operator, v] of Object.entries(results)) pair("boolean", `${a}`, operator, `${b}`, `${v}`)
    }
    sums.push({ type: "boolean", parts: [`${a}`], make: ([x]) => `!(${x})`, wanted: `${!a}` })
}

/** The parts as constants of their own, so that they have the right type. */
const constants = (s: Sum, i: number) => {
    const names = s.parts.map((_, k) => `P${i}_${k}`)
    return `${s.parts.map((p, k) => `const ${names[k]}: ${s.type} = ${p};`).join(" ")} const R${i} = ${s.make(names)};`
}

const good = sums.filter((s) => s.wanted !== null)
const quarters = 4
for (let quarter = 0; quarter < quarters; quarter++) {
    test.concurrent(`the compiler and the program both give what JavaScript gives, part ${quarter + 1}`, async () => {
        const mine = good.filter((_, i) => i % quarters === quarter)
        expect(mine.length).toBeGreaterThan(300)
        // Printing in parts, because one huge function takes `rustc` long.
        const functions: string[] = []
        for (let from = 0; from < mine.length; from += 50) {
            const lines = mine.slice(from, from + 50).map((s, k) => {
                const names = s.parts.map((_, n) => `v${from + k}_${n}`)
                return `${s.parts.map((p, n) => `let ${names[n]}: ${s.type} = ${p};`).join(" ")} print(R${from + k}); print(${s.make(names)});`
            })
            functions.push(`function part${from}(): void {\n${lines.join("\n")}\n}`)
        }
        const source = `${mine.map(constants).join("\n")}\n${functions.join("\n")}\n${main(functions.map((_, i) => `part${i * 50}();`).join(" "))}`
        const { out, err } = await execute(`constants-${quarter}`, source)
        expect(err).toBe("")
        const got = out.split("\n")
        const wrong = mine.flatMap((s, i) => {
            // TypeScript prints -0 as 0.
            const wanted = s.wanted === "-0" ? "0" : s.wanted!
            return got[2 * i] === wanted && got[2 * i + 1] === wanted ? [] : [{ sum: `${s.type}: ${s.make(s.parts)}`, wanted, compiler: got[2 * i], program: got[2 * i + 1] }]
        })
        expect(wrong).toEqual([])
    }, slow)
}

test("a constant that does not fit is refused", () => {
    const bad = sums.filter((s) => s.wanted === null)
    expect(bad.length).toBeGreaterThan(200)
    const wrong = bad.flatMap((s, i) => {
        const found = codes(`${constants(s, i)}\n${main("")}`)
        return found.join() === "L0410" ? [] : [`${s.type}: ${s.make(s.parts)} gives ${found.join()}`]
    })
    expect(wrong).toEqual([])
})

test("what is only known while running is not a constant", () => {
    for (const value of ["readLine()", "`${readLine() === null}`", "1 + twice(2)", "twice(2) + 1", "-twice(1)", "float(twice(1))", "!yes()", "[1]", "`${HALF}`"]) {
        const source = `const HALF: float32 = 0.1;\nfunction twice(n: int): int { return n * 2; }\nfunction yes(): boolean { return true; }\nconst A = ${value};\n${main("")}`
        expect({ value, codes: codes(source) }).toEqual({ value, codes: ["L0415"] })
    }
})

test("a part that does not fit is the reason, also deep inside", () => {
    const max = "9223372036854775807"
    for (const value of [`-(${max} + 1)`, `(${max} + 1) - 1`, `1 + (${max} * 2)`, `float(${max} + 1)`, `\`\${${max} + 1}\``]) {
        expect({ value, codes: codes(`const A = ${value};\n${main("")}`) }).toEqual({ value, codes: ["L0410"] })
    }
})

test.concurrent("a choice as a constant, also as text", async () => {
    const source = `type C = "red" | "blue";\nconst A: C = "blue";\nconst B: string = A;\nconst D = \`<\${A}>\`;\nconst E = A === "blue";\n${main('print(A); print(B + "!"); print(D); print(E);')}`
    expect((await execute("constant-choice", source)).out).toBe("blue\nblue!\n<blue>\ntrue\n")
}, slow)
