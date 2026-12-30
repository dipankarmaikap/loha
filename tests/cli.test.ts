import { expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { buildRust } from "../src/cli/rustc"

/** The source, or a built program: `LOHA=dist/loha bun test tests/cli.test.ts`. */
const cli = process.env.LOHA ? [resolve(process.env.LOHA)] : [process.execPath, join(import.meta.dir, "..", "src", "cli", "main.ts")]

test("run, build and check from the command line", () => {
    const folder = mkdtempSync(join(tmpdir(), "loha test "))
    const loha = (...args: string[]) => {
        const r = Bun.spawnSync([...cli, ...args], { cwd: folder, stdout: "pipe", stderr: "pipe" })
        return { code: r.exitCode, out: r.stdout.toString().replaceAll("\r\n", "\n"), err: r.stderr.toString() }
    }
    try {
        writeFileSync(join(folder, "app.loha"), 'function main(): void { print("hi"); }')
        writeFileSync(join(folder, "bad.loha"), "function main(): void { print(x); }")
        expect(loha("run", "app.loha")).toEqual({ code: 0, out: "hi\n", err: "" })
        const program = process.platform === "win32" ? "app.exe" : "app"
        expect(loha("build", "app.loha")).toEqual({ code: 0, out: `built ${program}\n`, err: "" })
        expect(existsSync(join(folder, program))).toBe(true)
        // Windows only starts programs by name that end in .exe, so the guide's `-o hello` gets one.
        const hello = process.platform === "win32" ? "hello.exe" : "hello"
        expect(loha("build", "app.loha", "-o", "hello")).toEqual({ code: 0, out: `built ${hello}\n`, err: "" })
        expect(existsSync(join(folder, hello))).toBe(true)
        expect(loha("build", "app.loha", "-o", "app.bin").out).toBe("built app.bin\n")
        expect(loha("build", "app.loha", "--rust").out).toContain("fn f_0_main()")
        writeFileSync(join(folder, "deep.loha"), "function f(n: int): int { return f(n + 1) + 1; } function main(): void { print(f(0)); }")
        expect(loha("run", "deep.loha").err).toContain("error L0610: ")
        writeFileSync(join(folder, "tests.loha"), 'test "ok" { assert(1 === 1); }')
        expect(loha("test", "tests.loha")).toEqual({ code: 0, out: "ok      ok\n\n1 passed, 0 failed\n", err: "" })
        const bad = loha("check", "bad.loha", "--json")
        expect(bad.code).toBe(1)
        expect(JSON.parse(bad.out).errors[0].code).toBe("L0401")
        expect(loha("run", "bad.loha").err).toStartWith("error L0401: ")
        expect(loha("run", "missing.loha").err).toBe("loha: cannot read `missing.loha`\n")
    } finally {
        rmSync(folder, { recursive: true, force: true })
    }
}, 60_000)

test("the command line protects files and explains what is wrong", async () => {
    const folder = mkdtempSync(join(tmpdir(), "loha files "))
    const loha = (args: string[], cwd = folder) => {
        const r = Bun.spawnSync([...cli, ...args], { cwd, stdout: "pipe", stderr: "pipe" })
        return { code: r.exitCode, out: r.stdout.toString().replaceAll("\r\n", "\n"), err: r.stderr.toString() }
    }
    const write = (name: string, text: string) => writeFileSync(join(folder, name), text)
    try {
        for (const name of ["app", "lib", "nested"]) mkdirSync(join(folder, name))
        const source = 'import { hi } from "../lib/hi";\nfunction main(): void { hi(); }'
        write("app/main.loha", source)
        write("app/plain", source)
        write("lib/hi.loha", 'export function hi(): void { print("hi"); }')

        // Nothing may be written over source code, whatever its name is.
        // On Windows, a program called `app/plain` becomes `app/plain.exe`, so the source is safe there.
        const sameName = process.platform === "win32" ? [] : [["app/plain", "-o", "app/plain"]]
        for (const args of [["app/main.loha", "-o", "app/main.loha"], ["app/main.loha", "-o", "./app/../lib/hi.loha"], ["app/main.loha", "--rust", "-o", "lib/hi.loha"], ["app/plain", "--rust", "-o", "app/plain"], ...sameName]) {
            const result = loha(["build", ...args])
            expect({ args, code: result.code, err: result.err }).toEqual({ args, code: 1, err: expect.stringContaining("this would replace your source file") })
        }
        expect(readFileSync(join(folder, "app/main.loha"), "utf8")).toBe(source)
        expect(readFileSync(join(folder, "lib/hi.loha"), "utf8")).toContain("export")

        // Every way to write the path of a file works the same.
        for (const [path, cwd] of [["app/main.loha", "."], ["./app/main.loha", "."], ["main.loha", "app"], ["./main.loha", "app"], ["../app/./main.loha", "lib"], [join(folder, "app", "main.loha"), "."]] as const) {
            expect({ path, ...loha(["run", path], join(folder, cwd)) }).toEqual({ path, code: 0, out: "hi\n", err: "" })
        }

        expect(loha(["build", "app/main.loha", "-o", "nested"]).err).toContain("is a folder")
        expect(loha(["build", "app/main.loha", "--rust", "-o", "new/folder/x.rs"]).code).toBe(0)
        expect(readFileSync(join(folder, "new/folder/x.rs"), "utf8")).toContain("fn main()")
        expect(loha(["check", "app/main.loha", "lib/hi.loha"]).err).toContain("one file at a time")

        // On every system, a name is only found with the right capitals.
        write("app/case.loha", 'import { hi } from "../lib/Hi";\nfunction main(): void { hi(); }')
        expect(loha(["check", "app/case.loha"]).err).toStartWith("error L0501: ")
        write("app/case2.loha", 'import { hi } from "../Lib/hi";\nfunction main(): void { hi(); }')
        expect(loha(["check", "app/case2.loha"]).err).toStartWith("error L0501: ")

        // Several at once, also while the same program is still running.
        write("slow.loha", 'function main(): void { print("start"); sleep(1500); print("end"); }')
        const start = (args: string[]) => Bun.spawn([...cli, ...args], { cwd: folder, stdout: "pipe", stderr: "pipe" })
        const together = [start(["run", "slow.loha"]), start(["run", "slow.loha"]), start(["run", "slow.loha"])]
        for (const p of together) {
            expect(await new Response(p.stdout).text()).toContain("end")
            expect(await p.exited).toBe(0)
        }
        const running = start(["run", "slow.loha"])
        await Bun.sleep(600)
        write("slow.loha", 'function main(): void { print("changed"); }')
        expect(loha(["run", "slow.loha"])).toEqual({ code: 0, out: "changed\n", err: "" })
        await running.exited
    } finally {
        rmSync(folder, { recursive: true, force: true })
    }
}, 90_000)

test("fmt, doctor and the version", async () => {
    const folder = mkdtempSync(join(tmpdir(), "loha fmt "))
    const loha = (args: string[], input = "", env: Record<string, string | undefined> = process.env) => {
        const r = Bun.spawnSync([...cli, ...args], { cwd: folder, env, stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe" })
        return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }
    }
    const write = (name: string, text: string) => writeFileSync(join(folder, name), text)
    const read = (name: string) => readFileSync(join(folder, name), "utf8")
    try {
        for (const name of ["sub", ".hidden", "node_modules"]) {
            mkdirSync(join(folder, name))
            write(`${name}/a.loha`, "const a=1;")
        }
        write("good.loha", "const a = 1;\n")
        write("other.ts", "const a=1;")
        expect(loha(["fmt", "--check", "."])).toEqual({ code: 1, out: "sub/a.loha\n", err: "" })
        expect(read("sub/a.loha")).toBe("const a=1;")
        expect(loha(["fmt", "."])).toEqual({ code: 0, out: "formatted sub/a.loha\n", err: "" })
        expect(read("sub/a.loha")).toBe("const a = 1;\n")
        for (const name of [".hidden/a.loha", "node_modules/a.loha", "other.ts"]) expect(read(name)).toBe("const a=1;")
        expect(loha(["fmt", "--check", "."])).toEqual({ code: 0, out: "", err: "" })

        // A file with a mistake stays as it is, and the others are still done.
        write("bad.loha", "const a = ;")
        write("late.loha", "const a=1;")
        const mixed = loha(["fmt", "bad.loha", "late.loha"])
        expect({ code: mixed.code, out: mixed.out }).toEqual({ code: 1, out: "formatted late.loha\n" })
        expect(mixed.err).toStartWith("error L0110: ")
        expect(read("bad.loha")).toBe("const a = ;")

        expect(loha(["fmt", "-"], "const a=1;")).toEqual({ code: 0, out: "const a = 1;\n", err: "" })
        expect(loha(["fmt"]).code).toBe(1)
        expect(loha(["fmt", "--wrong", "."]).err).toContain("no option")

        expect(loha(["--version"]).out).toMatch(/^loha \d+\.\d+\.\d+\n$/)
        const healthy = loha(["doctor"])
        expect(healthy.out).toContain("Everything Loha needs is here.")
        expect(healthy.code).toBe(0)
        const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "path"))
        const without = loha(["doctor"], "", { ...env, PATH: folder })
        expect(without.out).toContain("`rustc` was not found\n  fix: ")
        expect(without.code).toBe(1)
        const unlinked = await buildRust("fn main() {}", "x", "run", folder, ["-C", "linker=no-such-linker"])
        expect(unlinked).toMatchObject({ ok: false, problem: "linker" })
    } finally {
        rmSync(folder, { recursive: true, force: true })
    }
}, 60_000)
