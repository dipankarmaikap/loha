/** The examples in the guide and the specification must stay true. */
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { codes, main } from "./helpers"

for (const name of ["docs/GUIDE.md", "SPEC.md", "README.md"]) {
    const text = readFileSync(join(import.meta.dir, "..", name), "utf8").replaceAll("\r\n", "\n")
    const others: Record<string, string> = {}
    for (const match of text.matchAll(/```ts([^\n]*)\n([^]*?)\n```/g)) {
        const [, file, code] = match as unknown as [string, string, string]
        const line = text.slice(0, match.index).split("\n").length
        const named = /file=(\S+)/.exec(file)
        if (named !== null) others[named[1]!] = code
        test(`${name}:${line}`, () => {
            const wanted = /^\/\/ error: (L\d+)/.exec(code)
            const declares = /^(import|export|extern|type|function|test|const \w+ = [^;]*;\s*\/\/ top)/m.test(code)
            const whole = !declares ? main(code) : /function main\(/.test(code) ? code : `${code}\nfunction main(): void { }`
            expect(codes(whole, others)).toEqual(wanted === null ? [] : [wanted[1]!])
        })
    }
}
