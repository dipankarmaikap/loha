import { availableParallelism } from "node:os"
import { basename, join } from "node:path"
import { buildRust, type Mode } from "../src/cli/rustc"
import { analyze, compile, type ReadFile } from "../src/compiler/compile"

const folder = join(import.meta.dir, "..", ".loha-build", "tests")

/** A folder in memory. `source` is main.loha. */
export function files(source: string, others: Record<string, string> = {}): ReadFile {
    return (path) => (path === "main.loha" ? source : (others[path] ?? null))
}

export function codes(source: string, others: Record<string, string> = {}): string[] {
    return analyze("main.loha", files(source, others)).diagnostics.map((d) => d.code)
}

export function main(body: string): string {
    return `function main(): void {\n${body}\n}`
}

export interface Outside {
    files?: Record<string, string>
    /** What the program is started with, and what is typed into it. */
    values?: string[]
    input?: string
    folder?: string
}

/** Lets as many programs be built at once as the computer has room for. */
let free = Math.min(availableParallelism(), 8)
const waiting: (() => void)[] = []

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (free > 0) free--
    else await new Promise<void>((go) => waiting.push(go))
    try {
        return await work()
    } finally {
        const next = waiting.shift()
        if (next === undefined) free++
        else next()
    }
}

/** Compiles with the real Rust compiler. Returns the path of the program. */
export async function build(name: string, source: string, mode: Mode = "run", checked = mode !== "release", others: Record<string, string> = {}): Promise<string> {
    const { rust, diagnostics } = compile("main.loha", files(source, others), { checked, test: mode === "test" })
    if (rust === null) throw new Error(`${basename(name)}: ${diagnostics.map((d) => `${d.code} ${d.message} (line ${d.span.line})`).join("; ")}`)
    const built = await inTurn(() => buildRust(rust, `${name}${checked ? "" : "-wrap"}`, mode, folder))
    if (!built.ok) throw new Error(built.error)
    return built.program
}

/** Compiles and runs a program. */
export async function execute(name: string, source: string, mode: Mode = "run", checked = mode !== "release", outside: Outside = {}) {
    const program = await build(name, source, mode, checked, outside.files)
    const result = Bun.spawnSync([program, ...(outside.values ?? [])], { stdin: Buffer.from(outside.input ?? ""), cwd: outside.folder, stdout: "pipe", stderr: "pipe" })
    const text = (b: Buffer) => b.toString().replaceAll("\r\n", "\n")
    return { out: text(result.stdout), err: text(result.stderr), code: result.exitCode }
}

/** The lines a program prints. `before` goes in front of main. */
export async function lines(name: string, body: string, before = ""): Promise<string[]> {
    const result = await execute(name, `${before}\n${main(body)}`)
    if (result.err !== "" || result.code !== 0) throw new Error(`${name} ended with ${result.code}: ${result.err}`)
    return result.out.split("\n").slice(0, -1)
}
