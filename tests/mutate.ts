/**
 * Breaks the compiler on purpose, to see whether the tests notice.
 *
 *     bun tests/mutate.ts [file in src/check] [part] [parts]
 *
 * It turns one condition off, or swaps one `&&` and `||`, and runs the tests in
 * a copy of the repository. A change that no test notices needs a test, or an
 * entry in `harmless` below with the reason.
 *
 * `rustc` would take most of the time, so the tests do not reach it. Instead it
 * counts as noticed when a test program is no longer accepted, or when the Rust
 * code for it changes. The second kind is shown separately, because other Rust
 * code can still do the same. `bun tests/mutate.ts ownership.ts` takes a few
 * minutes. To do a part of a large file, `checker.ts 1 4` does the first quarter.
 * After adding tests, `AGAIN=report.txt bun tests/mutate.ts checker.ts` only does
 * the changes that an earlier run wrote to that file.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { join } from "node:path"

const root = join(import.meta.dir, "..")
const target = process.argv[2] ?? "ownership.ts"
const part = Number(process.argv[3] ?? 1)
const parts = Number(process.argv[4] ?? 1)
const work = join(root, ".loha-build", "mutate", target.replace(/\W/g, "-"), `${part}`)

/** Changes that cannot be noticed, by the line they change and what is done to it. */
const harmless: Record<string, string> = {
    // Nothing after `exit` or `return` runs, so there is no state. Every function below passes that on by itself.
    "never: if (start === null) return null": "no state goes in, so no state comes out",
    "never: if (state === null) return null": "each case passes a missing state on by itself, and reports nothing without one",
    // Only `exit(...)` ends inside an expression, and it gives no value that a place or another value could use.
    "never: if (after === null) return null": "a position inside a place cannot end the program",
    '|| at 34 becomes &&: if (after === null || root?.kind !== "local") return after': "both are certain: a value was worked out, and only variables can change",
    'never: if (after === null || root?.kind !== "local") return after': "both are certain: a value was worked out, and only variables can change",
    '|| at 37 becomes &&: return after === null || !isNameless(s.list) ? after : this.lose(after, heldBy(s), "gone", s.list.span)': "nothing looks at a list without a name when the list has one",
    '|| at 42 becomes &&: return e.operator === "&&" || e.operator === "||" ? meet(left, right) : right': "whatever is lost on the left is also lost on the right",
    '|| at 30 becomes &&: if (p.kind !== "field" || q.kind !== "field" || p.of.type.kind === "union") return false': "two steps from the same place are of the same kind",
    '&& at 42 becomes ||: if (entry?.kind === "type" && entry.node === node) this.typeOf(entry)': "looking up a type a second time changes nothing",
    '&& at 71 becomes ||: const named = (type.kind === "union" || type.kind === "choice") && type.name === null ? { ...type, name: name.text } : type': "only unions and choices have a name that can be missing",
    'never: } else if (f.name.text === "kind" && f.type.kind === "text") {': "the other way to read the field gives the same type",
    '&& at 24 becomes ||: if (a.kind === "int" && b.kind === "int" && a.type.kind === "int") {': "the checker only lets two values of one type through",
    '&& at 44 becomes ||: if (a.kind === "int" && b.kind === "int" && a.type.kind === "int") {': "the checker only lets two values of one type through",
    '&& at 26 becomes ||: if (a.kind === "float" && b.kind === "float") {': "the checker only lets two values of one type through",
    '&& at 27 becomes ||: if (a.kind === "string" && b.kind === "string" && e.operator === "+") return { ...a, value: a.value + b.value, span: e.span }': "the checker only lets two values of one type through",
    '&& at 50 becomes ||: if (a.kind === "string" && b.kind === "string" && e.operator === "+") return { ...a, value: a.value + b.value, span: e.span }': "the checker only lets two values of one type through",
    '&& at 27 becomes ||: if (a.kind === "string" && b.kind === "string") {': "the checker only lets two values of one type through",
    'never: if (v.kind === "boolean") return "not constant"': "the checker does not let a boolean be converted",
    'never: if (v.kind !== "int" || v.type.kind !== "int") return "not constant"': "the checker does not let anything else have a sign",
    '|| at 32 becomes &&: if (v.kind !== "int" || v.type.kind !== "int") return "not constant"': "the checker does not let anything else have a sign",
    'never: if (type.kind !== "int") return "does not fit"': "only called for whole numbers",
    '&& at 26 becomes ||: if (known !== null && typeof known !== "string") entry.value = known': "without a value there already is an error, and the program is not built",
    "never: if (from === undefined) return": "a file that was not found is an error before this",
    "|| at 37 becomes &&: const possible = key === null || union === null ? null : (this.facts.get(key)?.members ?? union.members)": "without a key there is nothing to remember",
    '|| at 43 becomes &&: if (test.kind === "invalid" || test.type.kind === "unknown") continue': "a value that is not valid always has an unknown type",
    "&& at 28 becomes ||: if (key !== null && possible !== null) {": "without a key there is nothing to remember",
    '&& at 38 becomes ||: if (condition.kind === "unary" && condition.operator === "!") return this.learn(condition.value, !holds)': "the other conditions prove nothing",
    'never: if (condition.kind !== "binary") return': "the other conditions prove nothing",
    'never: if (operator !== "===" && operator !== "!==") return': "the other conditions prove nothing",
    "never: if (key === null) return": "nobody looks up a missing key",
    "&& at 27 becomes ||: if (before !== null && fact !== undefined) {": "a fact about `null` only exists for a place that can be `null`",
    'never: if (n.kind === "for") {': "the variable of a loop cannot change",
    '&& at 24 becomes ||: if (fact.notNull && result.type.kind === "nullable") {': "a fact about `null` only exists for a place that can be `null`",
    '&& at 56 becomes ||: return e.kind === "invalid" || (e.kind === "use" && e.how === "view") ? e : this.use(e, "view")': "asking twice to look at a value changes nothing",
    '|| at 35 becomes &&: return e.kind === "invalid" || (e.kind === "use" && e.how === "view") ? e : this.use(e, "view")': "asking twice to look at a value changes nothing",
    '|| at 55 becomes &&: if (isFree(e.type) || e.type.kind === "unknown" || e.kind === "null") {': "both are types that can be reused freely",
    '|| at 39 becomes &&: return value.kind === "use" || value.kind === "invalid" ? value : this.use(value, "view")': "asking twice to look at a value changes nothing",
    '&& at 41 becomes ||: if (value.type.kind === "unknown" && value.kind === "invalid") return null': "only differs after an error",
    '&& at 81 becomes ||: if (clear !== null) items.forEach((e, i) => (items[i] = e.kind === "null" && e.type.kind === "null" ? this.owned(e, clear) : e))': "the two are always true together",
    "never: if (key === undefined) return this.invalid(e.span)": "only differs after an error",
    "&& at 41 becomes ||: const fact = { notNull: x.notNull && y.notNull, members }": "a place that can be `null` only has facts when it is not `null`, and other places ignore `notNull`",
    "&& at 41 becomes ||: if (equality && isFree(left.type) && isFree(right.type) && !sameType(left.type, right.type)) {": "the other operators refuse a value that can be `null` a few lines later",
    '|| at 33 becomes &&: if (view === local.id || next.has(view)) continue': "a variable never looks at itself",
}

const original = readFileSync(join(root, "src", "check", target), "utf8")
const lines = original.split("\n")

interface Change {
    line: number
    what: string
    text: string
}
const all: Change[] = []
lines.forEach((text, line) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(text)) return
    const condition = /^(\s*(?:\} )?(?:else )?if \()(.*)(\) (?:\{|return|this|state|set|for|throw|continue|break).*)$/.exec(text)
    if (condition !== null) all.push({ line, what: "never", text: `${condition[1]}false && (${condition[2]})${condition[3]}` })
    for (const [from, to] of [[" && ", " || "], [" || ", " && "]] as const) {
        for (let at = text.indexOf(from); at > 0; at = text.indexOf(from, at + 1)) {
            all.push({ line, what: `${from.trim()} at ${at} becomes ${to.trim()}`, text: text.slice(0, at) + to + text.slice(at + from.length) })
        }
    }
})
const show = (c: Change) => `${c.line + 1} ${c.what}: ${lines[c.line]!.trim().slice(0, 160)}`
// Without the number in front, because the lines may have moved since.
const again = process.env.AGAIN === undefined ? null : readFileSync(process.env.AGAIN, "utf8").split("\n")
const mine = (again === null ? all : all.filter((c) => again.some((l) => l.endsWith(show(c).replace(/^\d+/, ""))))).filter((_, i) => i % parts === part - 1)

/** The files that notice the most in the least time come first. The later ones only run when those saw nothing. */
const stages = [["messages", "rules"], ["errors", "guide", "objects", "together"], ["constant", "matrix", "outside", "programs", "run", "testing"]].map((names) => names.map((t) => `tests/${t}.test.ts`))
/** Takes the place of `buildRust`: notes what would have been built, and builds nothing. */
const preload = `
import { mock } from "bun:test"
import { createHash } from "node:crypto"
import { appendFileSync } from "node:fs"
import { join } from "node:path"
mock.module(join(import.meta.dir, "src/cli/rustc.ts"), () => ({
    buildRust: async (rust, name) => {
        appendFileSync(process.env.BUILT, name + " " + createHash("sha256").update(rust).digest("hex") + "\\n")
        return { ok: false, problem: "rust", error: "not built" }
    },
}))
`

interface Outcome {
    failed: string
    built: string
    rust: string
}

async function run(folder: string, tests: string[]): Promise<Outcome> {
    const log = join(folder, "built.log")
    rmSync(log, { force: true })
    const p = Bun.spawn([process.execPath, "test", "--preload", "./preload.ts", ...tests], {
        cwd: folder,
        env: { ...process.env, BUILT: log },
        stdout: "pipe",
        stderr: "pipe",
        timeout: 40_000,
        killSignal: "SIGKILL",
    })
    const text = await new Response(p.stderr).text()
    await p.exited
    const failed = [...text.matchAll(/^\(fail\) (.*?)(?: \[[\d.]+ms\])?$/gm)].map((m) => m[1]!).toSorted()
    // A test file that cannot even be loaded only shows in the totals.
    failed.push(...(text.match(/^ *\d+ (pass|fail|errors?)$/gm) ?? []))
    const rust = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").toSorted() : []
    // One that never ends is noticed too.
    return { failed: p.signalCode === null ? failed.join("\n") : "too slow", built: rust.map((l) => l.slice(0, l.lastIndexOf(" "))).join("\n"), rust: rust.join("\n") }
}

const unnoticed: string[] = []
const onlyRust: string[] = []
let noticed = 0
let next = 0

async function worker(id: number): Promise<void> {
    const folder = join(work, `${id}`)
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(folder, { recursive: true })
    for (const name of ["src", "tests", "examples", "docs", "package.json", "tsconfig.json"]) cpSync(join(root, name), join(folder, name), { recursive: true })
    writeFileSync(join(folder, "preload.ts"), preload)
    const file = join(folder, "src", "check", target)
    const before: Outcome[] = []
    for (const tests of stages) before.push(await run(folder, tests))
    if (before.some((b) => b.rust === "" && b.failed === "")) throw new Error("the tests did not run")
    while (next < mine.length) {
        if (next % 25 === 0) console.error(`${next} of ${mine.length}`)
        const c = mine[next++]!
        if (harmless[`${c.what}: ${lines[c.line]!.trim()}`] !== undefined) continue
        writeFileSync(file, lines.with(c.line, c.text).join("\n"))
        let found = false
        let otherRust = false
        for (let i = 0; i < stages.length && !found; i++) {
            const after = await run(folder, stages[i]!)
            found = after.failed !== before[i]!.failed || after.built !== before[i]!.built
            otherRust ||= after.rust !== before[i]!.rust
        }
        if (found) noticed++
        else if (otherRust) onlyRust.push(show(c))
        else {
            unnoticed.push(show(c))
            console.log(`nobody noticed ${show(c)}`)
        }
    }
    rmSync(folder, { recursive: true, force: true })
}

await Promise.all(Array.from({ length: Math.max(1, Math.min(4, availableParallelism() - 1)) }, (_, i) => worker(i)))
if (onlyRust.length > 0) console.log(`\nother Rust code, which only a run can judge:\n${onlyRust.join("\n")}`)
console.log(`\n${target}: ${mine.length} changes, ${noticed} noticed, ${onlyRust.length} with other Rust code, ${unnoticed.length} unnoticed`)
process.exitCode = unnoticed.length === 0 ? 0 : 1
