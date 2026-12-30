/**
 * What Loha says about some 400 small programs, wrong ones and right
 * ones: the code, the message, the fix and the labels, and that one mistake
 * gives one error. The programs and the answers are in `messages.txt`.
 *
 * After changing a message on purpose, write the answers again and read the
 * difference in Git: `UPDATE=1 bun test tests/messages.test.ts`
 */
import { expect, test } from "bun:test"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { analyze } from "../src/compiler/compile"
import { files } from "./helpers"

const path = join(import.meta.dir, "messages.txt")
const [head, inside, outside] = readFileSync(path, "utf8").replaceAll("\r\n", "\n").split(/^=== .*\n/m) as [string, string, string]
const declarations = head.split("\n").filter((line) => !line.startsWith("//")).join("\n")

function answer(source: string): string[] {
    const { diagnostics } = analyze("main.loha", files(declarations + source))
    return diagnostics.length === 0 ? ["ok"] : diagnostics.map((d) => [`${d.code} ${d.message}`, d.fix, ...d.related.map((r) => r.label)].filter((part) => part !== null).join(" | "))
}

function part(text: string, wrap: (source: string) => string): string {
    const answers = text.trim().split(/\n(?! )/).map((entry): [string, string[]] => {
        const [source, ...wanted] = entry.split("\n")
        return [source!, wanted.map((line) => line.trim())]
    })
    expect(new Set(answers.map(([source]) => source)).size).toBe(answers.length)
    return answers.map(([source, wanted]) => {
        const now = answer(wrap(source))
        if (!process.env.UPDATE) test(source, () => expect(now).toEqual(wanted))
        return `${source}\n${now.map((line) => `    ${line}\n`).join("")}`
    }).join("")
}

const inMain = part(inside, (source) => `function main(): void { ${source} }`)
const whole = part(outside, (source) => (source.includes("main") ? source : `${source}\nfunction main(): void { }`))
if (process.env.UPDATE) {
    writeFileSync(path, `${head}=== Inside main\n${inMain}=== Whole programs\n${whole}`)
    test("written again", () => {})
}
