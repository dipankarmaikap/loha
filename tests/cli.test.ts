import { expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const cli = join(import.meta.dir, "..", "src", "cli", "main.ts")

test("run, build and check from the command line", () => {
    const folder = mkdtempSync(join(tmpdir(), "loha test "))
    const loha = (...args: string[]) => {
        const r = Bun.spawnSync([process.execPath, cli, ...args], { cwd: folder, stdout: "pipe", stderr: "pipe" })
        return { code: r.exitCode, out: r.stdout.toString().replaceAll("\r\n", "\n"), err: r.stderr.toString() }
    }
    try {
        writeFileSync(join(folder, "app.loha"), 'function main(): void { print("hi"); }')
        writeFileSync(join(folder, "bad.loha"), "function main(): void { print(x); }")
        expect(loha("run", "app.loha")).toEqual({ code: 0, out: "hi\n", err: "" })
        const program = process.platform === "win32" ? "app.exe" : "app"
        expect(loha("build", "app.loha")).toEqual({ code: 0, out: `built ${program}\n`, err: "" })
        expect(existsSync(join(folder, program))).toBe(true)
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
        const r = Bun.spawnSync([process.execPath, cli, ...args], { cwd, stdout: "pipe", stderr: "pipe" })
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
        for (const args of [["app/main.loha", "-o", "app/main.loha"], ["app/main.loha", "-o", "./app/../lib/hi.loha"], ["app/main.loha", "--rust", "-o", "lib/hi.loha"], ["app/plain", "-o", "app/plain"]]) {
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
        const start = (args: string[]) => Bun.spawn([process.execPath, cli, ...args], { cwd: folder, stdout: "pipe", stderr: "pipe" })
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
