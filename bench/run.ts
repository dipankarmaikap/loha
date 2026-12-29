/**
 * Compares Loha with handwritten Rust: `bun bench/run.ts [rounds] [programs]`.
 * The programs take turns, so that a busy moment on the computer hits both.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { buildRust } from "../src/cli/rustc"
import { compile } from "../src/compiler/compile"

const rounds = Number(process.argv[2] ?? 7)
const folder = join(import.meta.dir, ".loha-build")
const read = (path: string) => {
    try {
        return readFileSync(join(import.meta.dir, path), "utf8")
    } catch {
        return null
    }
}

async function build(name: string, rust: string | null): Promise<string> {
    if (rust === null) throw new Error(`${name} does not compile`)
    const built = await buildRust(rust, name, "release", folder)
    if (!built.ok) throw new Error(built.error)
    return built.program
}

function time(program: string): { ms: number; out: string } {
    const start = performance.now()
    const r = Bun.spawnSync([program])
    return { ms: performance.now() - start, out: r.stdout.toString().trim() }
}

// The fastest run is the one that other programs disturbed least.
const fastest = (list: number[]) => Math.min(...list)

console.log("| Program | Handwritten Rust | Loha | Loha compared with Rust | Loha `--checked` |\n| --- | --- | --- | --- | --- |")
const all = ["primes", "maths", "matrix", "trees", "physics", "sorting", "scan", "words", "intmap", "lines", "small"]
for (const name of process.argv.length > 3 ? process.argv.slice(3) : all) {
    const loha = (checked: boolean) => compile(`${name}.loha`, read, { checked }).rust
    const programs = [
        await build(`${name}-rust`, read(`${name}.rs`)),
        await build(`${name}-loha`, loha(false)),
        await build(`${name}-checked`, loha(true)),
    ]
    const times: number[][] = [[], [], []]
    const outs = new Set<string>()
    for (let i = 0; i < rounds; i++) {
        programs.forEach((_, j) => {
            const k = (i + j) % 3
            const { ms, out } = time(programs[k]!)
            times[k]!.push(ms)
            outs.add(out)
        })
    }
    if (outs.size !== 1) throw new Error(`${name} gives different results: ${[...outs].join(", ")}`)
    const [rust, plain, checked] = times.map(fastest) as [number, number, number]
    console.log(`| ${name} | ${rust.toFixed(0)} | ${plain.toFixed(0)} | ${((plain / rust - 1) * 100).toFixed(1)}% | ${checked.toFixed(0)} |`)
}
