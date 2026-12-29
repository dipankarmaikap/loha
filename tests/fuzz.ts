/**
 * Looks for programs that Loha accepts and Rust refuses: `bun tests/fuzz.ts [seconds] [seed]`.
 *
 * It makes small random changes to the example programs. Most are refused by
 * Loha, which only has to happen without a crash. The rest must compile.
 * Programs that need nothing from outside also run, and a checked build has
 * to print the same as a release build.
 * This is not part of `bun test`, because it is different every time.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { join } from "node:path"
import { compile } from "../src/compiler/compile"
import { lex } from "../src/syntax/lexer"
import { files } from "./helpers"

const seconds = Number(process.argv[2] ?? 50)
let seed = Number(process.argv[3] ?? Date.now() % 1_000_000)
console.log(`seed ${seed}`)
const folder = join(import.meta.dir, "..", ".loha-build", "fuzz")
mkdirSync(folder, { recursive: true })

const below = (n: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
    return Math.floor((seed / 2 ** 32) * n)
}
const pick = <T>(list: T[]): T => list[below(list.length)]!

const root = join(import.meta.dir, "..")
const sources = ["examples", "examples/programs", "tests/fuzz", "tests/fuzz"].flatMap((dir) =>
    readdirSync(join(root, dir)).filter((f) => f.endsWith(".loha")).map((f) => readFileSync(join(root, dir, f), "utf8")),
)

/** Changes one to three small things in a program. */
function change(source: string): string {
    for (let n = 1 + below(3); n > 0; n--) {
        const tokens = lex(source, "main.loha").tokens.filter((t) => t.kind !== "end")
        const names = tokens.filter((t) => t.kind === "name")
        const t = pick(tokens)
        const cut = (from: number, to: number, text: string) => (source = source.slice(0, from) + text + source.slice(to))
        const name = pick(names)
        switch (below(9)) {
            case 0:
            case 1:
            case 2:
                // Another name from the same part of the program, which often has the right type.
                cut(name.span.start, name.span.end, pick(names.filter((o) => Math.abs(o.span.start - name.span.start) < 500)).text)
                break
            case 3:
                cut(name.span.start, name.span.start, pick(["own ", "mut ", ""]))
                break
            case 4:
                cut(name.span.end, name.span.end, pick([".clone()", ".length", "[0]", " === null", " + 1", ".next"]))
                break
            case 5: {
                // Without a marker or a copy.
                const all = [...source.matchAll(/\bown |\bmut |\.clone\(\)|\btry /g)]
                if (all.length > 0) {
                    const m = pick(all)
                    cut(m.index, m.index + m[0].length, "")
                }
                break
            }
            case 6: {
                // A line less, or a line twice.
                const lines = source.split("\n")
                const i = below(lines.length)
                lines.splice(i, 1, ...(below(2) === 0 ? [] : [lines[i]!, lines[i]!]))
                source = lines.join("\n")
                break
            }
            case 7:
                source = pick([() => source.replace(/\bconst\b/g, (c) => (below(8) === 0 ? "let" : c)), () => source.replace(/\blet\b/g, (c) => (below(8) === 0 ? "const" : c))])()
                break
            case 8:
                cut(t.span.start, t.span.end, pick(tokens).text)
        }
    }
    return source
}

let tried = 0
let compiled = 0
let ran = 0
let bad = 0
const seen = new Set<string>()
const end = Date.now() + seconds * 1000

async function work(id: number): Promise<void> {
    while (Date.now() < end) {
        const source = change(pick(sources))
        tried++
        if (tried % 50 === 0) await Bun.sleep(0)
        let rust: string | null
        try {
            rust = compile("main.loha", files(source), { checked: false, test: below(4) === 0 }).rust
        } catch (e) {
            report(source, `the compiler crashed: ${(e as Error).stack?.split("\n").slice(0, 3).join(" ")}`)
            continue
        }
        if (rust === null || seen.has(rust)) continue
        seen.add(rust)
        compiled++
        const file = join(folder, `work-${id}`)
        writeFileSync(`${file}.rs`, rust)
        // Checks everything, without making a program.
        const r = Bun.spawn(["rustc", "--edition=2021", "--crate-name=program", "--crate-type=bin", "--emit=metadata", "-o", `${file}.rmeta`, `${file}.rs`], { stdout: "ignore", stderr: "pipe" })
        const errors = await new Response(r.stderr).text()
        if ((await r.exited) !== 0) report(source, errors.slice(0, 1200))
        else if (!/unsafe|rt::(exit|sleep|now|clock|math_random|readLine|program|listen|connect|read|write|append|delete|list|is)/.test(rust.slice(rust.indexOf("use rt::{")))) await compare(source, file)
    }
}

/** Runs a program in both modes. A checked one may stop where the other carries on, but until then they agree. */
async function compare(source: string, file: string): Promise<void> {
    const results: { out: string; err: string; code: number }[] = []
    for (const checked of [true, false]) {
        const { rust } = compile("main.loha", files(source), { checked })
        if (rust === null) return
        writeFileSync(`${file}.rs`, rust)
        const program = `${file}${process.platform === "win32" ? ".exe" : ""}`
        const built = Bun.spawn(["rustc", "--edition=2021", "--crate-name=program", "-C", checked ? "opt-level=0" : "opt-level=2", "-C", "debuginfo=0", "-C", "panic=abort", "-o", program, `${file}.rs`], { stdout: "ignore", stderr: "ignore" })
        if ((await built.exited) !== 0) return report(source, "it compiles as a check but not as a program")
        const running = Bun.spawn([program], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 5000 })
        const [out, err] = await Promise.all([new Response(running.stdout).text(), new Response(running.stderr).text()])
        const code = await running.exited
        // Killed because it never ends, which a small change can easily cause.
        if (running.signalCode !== null) return
        results.push({ out, err, code })
    }
    ran++
    const [checked, release] = results as [(typeof results)[0], (typeof results)[0]]
    for (const r of results) if (r.code !== 0 && !/^error L06\d\d: /m.test(r.err) && !r.err.includes("overflowed its stack")) return report(source, `it ended with ${r.code}: ${r.err}`)
    if (checked.code === 0 ? checked.out !== release.out || release.code !== 0 : !release.out.startsWith(checked.out)) {
        report(source, `checked and release builds differ:\n${JSON.stringify(checked)}\n${JSON.stringify(release)}`.slice(0, 1500))
    }
}

function report(source: string, problem: string): void {
    const path = join(folder, `bad-${bad++}.loha`)
    writeFileSync(path, source)
    console.log(`\n${path}\n${problem}`)
}

await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 1) }, (_, i) => work(i)))
console.log(`\n${tried} programs tried, ${compiled} accepted by Loha, ${ran} run in both modes, ${bad} problems`)
process.exitCode = bad === 0 ? 0 : 1
