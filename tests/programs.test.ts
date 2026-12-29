/** The five real programs that version 1 has to be able to express. */
import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { connect, type Socket } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { build, execute, type Outside } from "./helpers"

const slow = 120_000
const temp = mkdtempSync(join(tmpdir(), "loha programs "))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

const source = (name: string) => readFileSync(join(import.meta.dir, "..", "examples", "programs", `${name}.loha`), "utf8")
const run = (name: string, values: string[], more: Outside = {}) => execute(`program-${name}`, source(name), "release", true, { values, ...more })

for (const name of ["todo", "json", "search", "server", "snake"]) {
    test.concurrent(`${name}: its own tests pass, and it has no unsafe code`, async () => {
        const r = await execute(`program-${name}`, source(name), "test")
        expect(r.out).toEndWith(" passed, 0 failed\n")
        expect(r.out).not.toContain("failed  ")
        expect(r.code).toBe(0)
    }, slow)
}

test.concurrent("todo", async () => {
    const folder = join(temp, "todo")
    mkdirSync(folder)
    const todo = (...values: string[]) => run("todo", values, { folder })
    expect((await todo()).out).toBe("Nothing to do.\n")
    await todo("add", "buy milk")
    expect((await todo("add", "wash up")).out).toBe("1. [ ] buy milk\n2. [ ] wash up\n")
    expect((await todo("done", "1")).out).toBe("1. [x] buy milk\n2. [ ] wash up\n")
    expect(await todo("done", "9")).toEqual({ out: "", err: "there is no task 9\n", code: 1 })
    expect((await todo("what")).code).toBe(2)
    writeFileSync(join(folder, "todo.txt"), "nonsense")
    expect(await todo("list")).toEqual({ out: "", err: "todo.txt: line 1 is not a task\n", code: 1 })
}, slow)

test.concurrent("json", async () => {
    const value = { name: "é \"q\" \u0001 \\ 😀", list: [1, -2.5, 1e21, true, null, [], {}], deep: { a: { b: ["x"] } } }
    const file = join(temp, "data.json")
    writeFileSync(file, JSON.stringify(value).replace("😀", "\\ud83d\\ude00"))
    const r = await run("json", [file])
    expect(r).toMatchObject({ err: "", code: 0 })
    expect(r.out).toBe(`${JSON.stringify(value, null, 2)}\n`)
    expect((await run("json", [file, "deep"])).out).toBe(`${JSON.stringify(value.deep, null, 2)}\n`)
    writeFileSync(join(temp, "deep.json"), "[".repeat(100_000))
    expect((await run("json", [join(temp, "deep.json")])).err).toContain("too many levels")
}, slow)

test.concurrent("search", async () => {
    const folder = join(temp, "search")
    mkdirSync(join(folder, "inner"), { recursive: true })
    writeFileSync(join(folder, "a.txt"), "one Needle\nnothing\n  needle two")
    writeFileSync(join(folder, "inner", "b.txt"), "needle")
    writeFileSync(join(folder, "data.bin"), Buffer.from([255, 254, 0]))
    expect(await run("search", ["needle", "."], { folder })).toEqual({ out: "./a.txt:3: needle two\n./inner/b.txt:1: needle\n2 matches in 2 files\n", err: "", code: 0 })
    expect((await run("search", ["-i", "NEEDLE", "a.txt", "none"], { folder }))).toEqual({ out: "a.txt:1: one Needle\na.txt:3: needle two\n2 matches in 1 files\n", err: "none: not found\n", code: 0 })
}, slow)

test.concurrent("server", async () => {
    const folder = join(temp, "site")
    mkdirSync(folder)
    writeFileSync(join(folder, "index.html"), "<h1>Hi</h1>")
    writeFileSync(join(temp, "secret.txt"), "secret")
    const program = await build("program-server", source("server"), "release", true)
    // Only now, because another program could take the port during the build.
    const spare = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })
    const { port } = spare
    spare.stop(true)
    const server = Bun.spawn([program, String(port), folder], { stdout: "ignore", stderr: "pipe" })
    try {
        let ready = false
        for (let i = 0; i < 100 && !ready && server.exitCode === null; i++) {
            ready = await fetch(`http://127.0.0.1:${port}/none`).then(() => true, () => false)
            if (!ready) await Bun.sleep(50)
        }
        if (!ready) {
            const code = server.exitCode
            server.kill()
            throw new Error(`the server did not start on port ${port}, exit code ${code}: ${await new Response(server.stderr).text()}`)
        }
        const get = async (path: string, options: RequestInit = {}) => {
            const r = await fetch(`http://127.0.0.1:${port}${path}`, options)
            return [r.status, await r.text()]
        }
        expect(await get("/hello?name=Sam%20%C3%A9")).toEqual([200, "Hello Sam é!\n"])
        expect(await get("/")).toEqual([200, "<h1>Hi</h1>"])
        expect(await get("/none")).toEqual([404, "not found\n"])
        expect(await get("/%2e%2e/secret.txt")).toEqual([404, "not found\n"])
        expect(await get("/a", { method: "POST" })).toEqual([405, "only GET works here\n"])
        // Visitors who say nothing, or stop halfway, do not hold up the others.
        const silent = await Promise.all(Array.from({ length: 40 }, (_, i) => {
            const socket = connect(port, "127.0.0.1")
            return new Promise<Socket>((done) => socket.on("connect", () => {
                if (i % 2 === 0) socket.write("GET /hello HT")
                done(socket)
            }))
        }))
        const before = Number((await get("/count"))[1])
        const start = performance.now()
        const all = await Promise.all(Array.from({ length: 200 }, () => get("/count")))
        expect(all.every(([status]) => status === 200)).toBe(true)
        expect(performance.now() - start).toBeLessThan(5000)
        expect(await get("/count")).toEqual([200, `${before + 201}\n`])
        // One of them finishes after all.
        const answer = new Promise<string>((done) => silent[0]!.once("data", (d) => done(d.toString())))
        silent[0]!.write("TP/1.1\r\n\r\n")
        expect(await answer).toStartWith("HTTP/1.1 200 OK")
        // Someone who stays silent is let go.
        await new Promise((done) => (silent[1]!.on("close", done), silent[1]!.resume()))
        expect(performance.now() - start).toBeGreaterThan(8000)
        expect(await get("/hello")).toEqual([200, "Hello!\n"])
        silent.forEach((s) => s.destroy())
    } finally {
        server.kill()
    }
}, slow)

test.concurrent("snake", async () => {
    const r = await run("snake", ["200"])
    expect(r.code).toBe(0)
    expect(r.out.split("\n")).toHaveLength(12)
    // The same seed always plays the same game.
    expect((await run("snake", ["200"])).out).toBe(r.out)
}, slow)
