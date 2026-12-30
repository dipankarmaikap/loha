/** Several files, the standard library, and calls to C. */
import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { connect } from "node:net"
import { join } from "node:path"
import { compile } from "../src/compiler/compile"
import { build, codes, execute, files, main } from "./helpers"

const slow = 60_000

test.concurrent("types, functions and constants from other files", async () => {
    const source = `
        import { Shape, area as size, unit } from "./shapes/shape";
        import { double } from "./maths";
        const local = unit * 3;
        function area(): string { return "mine"; }
        function main(): void {
            const s: Shape = { kind: "box", side: 2 };
            print(size(s)); print(local); print(area()); print(double(unit));
        }`
    const files = {
        "shapes/shape.loha": `
            import { double } from "../maths";
            export type Shape = { kind: "box"; side: int } | { kind: "dot" };
            export const unit = base + 1;
            const base = 4;
            export function area(shape: Shape): int { switch (shape.kind) { case "box": return double(shape.side); case "dot": return 0; } }
            function hidden(): void { }`,
        // Files may import each other.
        "maths.loha": `
            import { unit } from "./shapes/shape";
            export function double(n: int): int { return n * 2 + unit - unit; }`,
    }
    expect(await execute("modules", source, "run", true, { files })).toEqual({ out: "4\n15\nmine\n10\n", err: "", code: 0 })
}, slow)

test("mistakes between files", () => {
    expect(codes("export const a = 1;")).toEqual([])
    expect(codes("const a = 1;")).toEqual(["L0412"])
    expect(compile("main.loha", files('test "a" { }'), { checked: true }).diagnostics.map((d) => d.code)).toEqual(["L0412"])
    const others = { "a.loha": "export type T = { x: int }; function hidden(): void { } export const n = 1; export const text: int = \"a\";", "b.loha": "export type T = { x: int }; export function make(): T { return { x: 1 }; }" }
    const start = "function main(): void { }"
    expect(codes(`import { hidden } from "./a"; ${start}`, { "a.loha": "function hidden(): void { }" })).toEqual(["L0502"])
    expect(codes(`import { nothing } from "./a"; ${start}`, { "a.loha": "" })).toEqual(["L0502"])
    expect(codes(`import { n } from "a"; ${start}`, { "a.loha": "" })).toEqual(["L0501"])
    expect(codes(`import { n } from "./a"; import { n } from "./b"; ${start}`, { "a.loha": "export const n = 1;", "b.loha": "export const n = 1;" })).toEqual(["L0402"])
    expect(codes(`import { n } from "./a"; ${start}`, others)).toEqual(["L0403"])
    // Two types with the same fields are still two types.
    expect(codes(`import { T } from "./a"; import { make } from "./b"; function main(): void { const t: T = make(); }`, { ...others, "a.loha": "export type T = { x: int };" })).toEqual(["L0403"])
})

test.concurrent("files, arguments and input", async () => {
    const folder = mkdtempSync(join(tmpdir(), "loha files "))
    try {
        const r = await execute("files", `
            function count(path: string): int throws FileError { return (try readFile(path)).split("\\n").length; }
            function work(path: string): void throws FileError {
                try writeFile(path, "one\\n"); try appendFile(path, "two");
                print(try readFile(path)); print(try count(path)); print(isFile(path)); print(isFolder(path));
                try writeBytes(path + "2", [104, 105]); print((try readBytes(path + "2")).length);
                for (const name of try listFolder(programArguments()[0])) { print(name); }
                try deleteFile(path + "2"); print(isFile(path + "2"));
            }
            function main(): void {
                const list = programArguments();
                print(list.length); print(list[1]);
                work(\`\${list[0]}/note.txt\`) catch (e) { print(e.message); return; }
                const missing = readFile(list[0] + "/none") catch (e) { print(e.message); return; };
            }`, "run", true, { values: [folder, "é ü"] })
        expect(r).toEqual({ out: "2\né ü\none\ntwo\n2\ntrue\nfalse\n2\nnote.txt\nnote.txt2\nfalse\nnot found\n", err: "", code: 0 })
        expect(readFileSync(join(folder, "note.txt"), "utf8")).toBe("one\ntwo")
        expect(existsSync(join(folder, "note.txt2"))).toBe(false)
    } finally {
        rmSync(folder, { recursive: true, force: true })
    }
}, slow)

test.concurrent("reading lines, writing errors, time and exit", async () => {
    const r = await execute("input", main(`
        let sum = 0;
        while (true) {
            const line = readLine();
            if (line === null) { break; }
            sum += parseInt(line) catch 100;
        }
        print(sum); write("no line"); printError("problem");
        const start = clock(); sleep(20); assert(clock() - start >= 19.0); assert(now() > 1700000000000);
        const r = Math.random(); assert(r >= 0 && r < 1);
        exit(3);
        print("never");`), "run", true, { input: "1\r\n2\nx\n4" })
    expect(r).toEqual({ out: "107\nno line", err: "problem\n", code: 3 })
}, slow)

test.concurrent("a server and a client", async () => {
    const free = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })
    const port = String(free.port)
    free.stop()
    const r = await execute("network", `
        function talk(port: int): void throws NetworkError {
            const server = try listen("127.0.0.1", port);
            const client = try connect("127.0.0.1", port);
            const guest = try accept(server);
            try send(client, "hello");
            print(textFromBytes(try receive(guest, 100)) === "hello");
            try sendBytes(guest, [111, 107]);
            print((try receive(client, 1)).length);
        }
        function main(): void {
            const port = parseInt(programArguments()[0]) catch 0;
            talk(port) catch (e) { print(e.message); }
            const none = connect("127.0.0.1", 99999) catch (e) { print(e.message); return; };
        }`, "run", true, { values: [port] })
    expect(r).toEqual({ out: "true\n1\n99999 is not a port\n", err: "", code: 0 })
}, slow)

test.concurrent("C functions and raw memory", async () => {
    const r = await execute("extern", `
        import { abs } from "./c";
        extern function abs2(x: int32): int32;
        extern function strlen(text: Pointer<uint8>): uint64;
        extern function qsort(data: Pointer<int32>, count: uint64, size: uint64, order: Pointer<void>): void;
        extern function malloc(size: uint64): Pointer<float>;
        extern function free(at: Pointer<float>): void;
        function main(): void {
            unsafe {
                print(abs(-5));
                let text = "hello".bytes(); text.push(0);
                print(strlen(pointerTo(mut text)));
                const memory = malloc(16);
                store(memory, 1.5); store(offset(memory, 1), 2.5);
                print(load(memory) + load(offset(memory, 1)));
                free(memory);
                let n = 3; const p = pointerTo(mut n); store(p, load(p) + 1); print(n);
                const none: Pointer<int> = nullPointer(); print(none === nullPointer());
            }
        }`.replace("extern function abs2(x: int32): int32;", "").replace("extern function qsort(data: Pointer<int32>, count: uint64, size: uint64, order: Pointer<void>): void;", ""), "run", true, {
        files: { "c.loha": "export extern function abs(x: int32): int32; extern function strlen(t: Pointer<uint8>): uint64;" },
    })
    expect(r).toEqual({ out: "5\n5\n4\n4\ntrue\n", err: "", code: 0 })
}, slow)

test.concurrent("C can call a Loha function", async () => {
    const source = `
        extern function qsort(data: Pointer<int32>, count: uint64, size: uint64, order: (a: Pointer<int32>, b: Pointer<int32>) => int32): void;
        function order(a: Pointer<int32>, b: Pointer<int32>): int32 { unsafe { return load(a) - load(b); } }
        function main(): void {
            unsafe { let l: int32[] = [3, 1, 2]; qsort(pointerTo(mut l), 3, 4, order); print(\`\${l[0]}\${l[1]}\${l[2]}\`); }
        }`
    expect(await execute("callback", source)).toEqual({ out: "123\n", err: "", code: 0 })
    expect(codes("extern function f(g: (a: string) => int32): void; function main(): void { }")).toEqual(["L0802"])
    expect(codes(`extern function f(g: (a: int) => void): void; function show(a: int): void { print(a); }
        function pass(g: (a: int) => void): void { unsafe { f(g); } } function main(): void { pass(show); }`)).toEqual(["L0802"])
}, slow)

test.concurrent("other programs, the environment, and replacing files", async () => {
    const folder = mkdtempSync(join(tmpdir(), "loha run "))
    try {
        const r = await execute("others", `
            function files(folder: string): void throws FileError {
                const path = folder + "/a/b";
                try makeFolder(path); try replaceFile(path + "/x", "one"); try replaceFile(path + "/x", "two");
                try renameFile(path + "/x", path + "/y"); print(try readFile(path + "/y")); print((try listFolder(path)).join(","));
                try deleteFile(path + "/y"); try deleteFolder(path); print(isFolder(path));
            }
            function main(): void {
                const words = programArguments();
                const r = runProgram(words[0], ["-e", words[1]], "x".repeat(300000)) catch (e) { print(e.message); return; };
                print(\`\${r.code} \${r.output} \${r.errors}\`);
                runProgram("no such program", [], "") catch (e) { print(e.message); }
                print(environment("PATH") !== null); print(environment("a=b") === null);
                files(words[2]) catch (e) { print(\`\${e.path} \${e.message}\`); }
            }`, "run", true, { values: [process.execPath, "const t = await Bun.stdin.text(); process.stdout.write('got ' + t.length); process.stderr.write('note'); process.exitCode = 3", folder] })
        expect(r).toEqual({ out: "3 got 300000 note\nnot found\ntrue\ntrue\ntwo\ny\nfalse\n", err: "", code: 0 })
    } finally {
        rmSync(folder, { recursive: true, force: true })
    }
}, slow)

test.concurrent("waiting for several connections, and time limits", async () => {
    const free = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })
    const port = String(free.port)
    free.stop()
    const r = await execute("waiting", `
        function talk(port: int): void throws NetworkError {
            const server = try listen("127.0.0.1", port);
            print(waitReady(1) === null);
            try watchServer(server, 0);
            const one = try connect("127.0.0.1", port); print(waitReady(5000) === 0); const a = try accept(server);
            const two = try connect("127.0.0.1", port); print(waitReady(5000) === 0); const b = try accept(server);
            try watch(a, 1); try watch(b, 2);
            print(waitReady(50) === null);
            try send(two, "hi"); print(waitReady(5000) === 2);
            // Told once, until the data is taken.
            print(waitReady(50) === null);
            print((try receive(b, 1)).length); print(waitReady(5000) === 2); print((try receive(b, 9)).length);
            closeIt(own one); print(waitReady(5000) === 1); print((try receive(a, 9)).length);
            try setTimeLimit(two, 30);
            const none = try receive(two, 1);
        }
        function closeIt(c: own Connection): void { }
        function again(port: int): void throws NetworkError {
            // The port is free again once the server is gone.
            sleep(200); const server = try listen("127.0.0.1", port); print("listening again");
        }
        function main(): void {
            const port = parseInt(programArguments()[0]) catch 0;
            talk(port) catch (e) { print(e.message); }
            again(port) catch (e) { print(e.message); }
        }`, "run", true, { values: [port] })
    expect(r).toEqual({ out: "true\ntrue\ntrue\ntrue\ntrue\ntrue\n1\ntrue\n1\ntrue\n0\nit took too long\nlistening again\n", err: "", code: 0 })
}, slow)

test("the same C function with two shapes", () => {
    const c = "extern function abs(x: int32): int32;"
    expect(codes(`import { a } from "./c"; extern function abs(x: int64): int64; function main(): void { }`, { "c.loha": `${c} export const a = 1;` })).toEqual(["L0802"])
})

test("a busy server does not turn visitors away", async () => {
    // Windows refuses new visitors when 128 are waiting. Loha takes them in while the program does something else.
    const body = `
        const port = parseInt(programArguments()[0]) catch 0;
        const server = listen("127.0.0.1", port) catch (e) { print(e.message); return; };
        watchServer(server, 7) catch (e) { return; };
        print("ready");
        sleep(1500);
        let all: Connection[] = [];
        while (all.length < 300) {
            const id = waitReady(5000);
            if (id === null) { print("nobody"); return; }
            assert(id === 7);
            const c = accept(server) catch (e) { return; };
            send(c, "hi") catch (e) { };
            all.push(own c);
        }
        print(all.length);
        // Everyone was let in, so there is no news left.
        print(waitReady(50) === null);`
    const program = await build("busy-server", main(body))
    const spare = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })
    const { port } = spare
    spare.stop(true)
    const server = Bun.spawn([program, String(port)], { stdout: "pipe", stderr: "pipe" })
    const reader = server.stdout.getReader()
    expect(new TextDecoder().decode((await reader.read()).value).trim()).toBe("ready")
    const visits = await Promise.all(Array.from({ length: 300 }, () => new Promise<string>((done) => {
        const socket = connect(port, "127.0.0.1")
        socket.on("data", (d) => done(d.toString()))
        socket.on("error", (e) => done(e.message))
    })))
    expect(visits.filter((v) => v !== "hi")).toEqual([])
    let rest = ""
    for (let part = await reader.read(); !part.done; part = await reader.read()) rest += new TextDecoder().decode(part.value)
    expect(rest.replaceAll("\r\n", "\n")).toBe("300\ntrue\n")
}, 60_000)
