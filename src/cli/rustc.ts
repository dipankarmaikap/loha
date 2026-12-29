import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"

export type Mode = "run" | "release" | "test"

const flags: Record<Mode, string[]> = {
    run: ["-C", "opt-level=1", "-C", "debuginfo=0", "-C", "panic=abort"],
    release: ["-C", "opt-level=3", "-C", "codegen-units=1", "-C", "strip=symbols", "-C", "panic=abort"],
    // The test runner catches problems and carries on, which needs unwinding.
    test: ["-C", "opt-level=1", "-C", "debuginfo=0"],
}

export type Built = { ok: true; program: string } | { ok: false; error: string; problem: "rust" | "linker" | "loha" }

/**
 * Compiles Rust source into `folder`. Does nothing when the same source was
 * built there before. The name of the program follows from what is in it, so
 * several builds of one file never get in each other's way.
 */
export async function buildRust(rust: string, name: string, mode: Mode, folder: string, extra: string[] = []): Promise<Built> {
    const id = createHash("sha256").update(JSON.stringify([rust, flags[mode], extra])).digest("hex").slice(0, 16)
    const group = `${basename(name, ".loha")}-${mode}-`
    const end = process.platform === "win32" ? ".exe" : ""
    const program = join(folder, `${group}${id}${end}`)
    if (existsSync(program)) {
        // Still in use, so not old. Another build may be removing old ones.
        const now = new Date()
        quietly(() => utimesSync(program, now, now))
        return { ok: true, program }
    }

    mkdirSync(folder, { recursive: true })
    removeOld(folder, group)
    const base = join(folder, `${group}${id}-${process.pid}-${++count}`)
    writeFileSync(`${base}.rs`, rust)
    const unfinished = `${base}${end}`
    let result
    let errors
    try {
        result = Bun.spawn(
            ["rustc", "--edition=2021", "--crate-name=program", "--crate-type=bin", ...flags[mode], ...extra, "-o", unfinished, `${base}.rs`],
            { stdout: "ignore", stderr: "pipe" },
        )
        errors = await new Response(result.stderr).text()
        await result.exited
    } catch {
        return { ok: false, problem: "rust", error: "error L0901: the Rust compiler `rustc` was not found\n  fix: run `loha doctor`, which says what to install\n  learn more: loha explain L0901" }
    }
    if (result.exitCode !== 0) {
        writeFileSync(`${base}.log`, errors)
        // A failed link means the computer is missing a tool. Anything else is our mistake.
        const link = /^error: (linking with|linker )/m.test(errors)
        const text = link
            ? "error L0901: Rust is installed, but it could not put the program together\n  fix: run `loha doctor`, which says what to install. If the program uses a C library, give its folder with `-L`"
            : "error L0902: Loha made Rust code that does not compile. This is a bug in Loha, not in your code"
        return { ok: false, problem: link ? "linker" : "loha", error: `${text}\n  details: ${base}.log` }
    }
    quietly(() => rmSync(`${base}.rs`))
    try {
        renameSync(unfinished, program)
    } catch (error) {
        // Another build of the same program was first, and it may be running already.
        quietly(() => rmSync(unfinished))
        if (!existsSync(program)) throw error
    }
    return { ok: true, program }
}

let count = 0

/** Removes what earlier builds of a file left behind, but nothing that may still be starting. */
function removeOld(folder: string, group: string): void {
    const hourAgo = Date.now() - 3_600_000
    for (const file of readdirSync(folder)) {
        if (!file.startsWith(group) || !/^[0-9a-f]{16}/.test(file.slice(group.length))) continue
        quietly(() => {
            if (statSync(join(folder, file)).mtimeMs < hourAgo) rmSync(join(folder, file))
        })
    }
}

/** For cleaning up, which may fail without harm: a program that still runs cannot be removed. */
function quietly(work: () => void): void {
    try {
        work()
    } catch {
        // Tried again with the next build.
    }
}
