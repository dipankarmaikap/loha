import { expect, test } from "bun:test"
import { join } from "node:path"
import { buildRust } from "../src/cli/rustc"
import { compile } from "../src/compiler/compile"
import { codes, execute, files, lines, main } from "./helpers"

const slow = 60_000

test.concurrent("objects: read, change, keep, move, clone", async () => {
    expect(await lines("objects", `
        let user: User = { name: "Sam", age: 30, home: { city: "Oslo" }, tags: ["a"] };
        birthday(mut user); print(greet(user));
        user.home.city += "!"; user.tags.push("b"); user.tags[0] = "z"; user.age *= 2;
        const other = user.clone(); user.age = 1;
        print(\`\${other.age} \${user.age} \${user.home.city} \${user.tags.join("-")}\`);
        const home = user.home; print(home.city);
        const moved = user; print(moved.name);
        const tags = own moved.tags; print(tags.length);
        print(keep(own other));
        let n = 1; bump(mut n); print(n);
        let s = "x"; add(mut s, s); print(s);
        user = { name: "New", age: 0, home: { city: "Rome" }, tags: [] }; print(user.name);
        let pair: Pair = { a: { city: "A" }, b: { city: "B" } };
        both(mut pair.a, pair.b); print(pair.a.city);
    `, `
        type Home = { city: string };
        type User = { name: string; age: int; home: Home; tags: string[] };
        type Pair = { a: Home; b: Home };
        function greet(user: User): string { return \`Hello \${user.name} \${user.age}\`; }
        function birthday(user: mut User): void { user.age += 1; user.name = user.name + "my"; }
        function keep(user: own User): int { user.tags.push("last"); return user.tags.length; }
        function bump(n: mut int): void { n += 1; }
        function add(to: mut string, more: string): void { to += more; to += to; }
        function both(a: mut Home, b: Home): void { a.city = a.city + b.city; }
    `)).toEqual(["Hello Sammy 31", "62 1 Oslo! z-b", "Oslo!", "Sammy", "2", "3", "2", "xxxx", "New", "AB"])
}, slow)

test.concurrent("null, lists and trees", async () => {
    expect(await lines("null", `
        let head: Item | null = null;
        for (const i of range(0, 4)) { head = { value: i, next: head }; }
        print(sum(head)); print(count(head));
        if (head !== null) { head.value = 10; if (head.next !== null) { head.next.value = 20; } }
        print(sum(head));
        if (head !== null) { const rest = take(mut head.next); print(sum(rest)); print(sum(head)); }
        let tree: Tree | null = null;
        for (const i of [5, 2, 8, 1, 9, 2]) { insert(mut tree, i); }
        let out: int[] = []; collect(tree, mut out);
        let text = ""; for (const v of out) { text += \`\${v} \`; } print(text);
        let maybe: int | null = null; print(maybe === null); maybe = 3; print(maybe + 1); print(maybe === 3);
        let name: string | null = "a"; print(name === "a"); name = null; print(name === "a");
        const found = find([{ value: 1, next: null }, { value: 2, next: null }], 2);
        if (found === null) { print("none"); return; }
        print(found.value);
    `, `
        type Item = { value: int; next: Item | null };
        type Tree = { value: int; left: Tree | null; right: Tree | null };
        function sum(item: Item | null): int { if (item === null) { return 0; } return item.value + sum(item.next); }
        function count(head: Item | null): int { let n = 0; let at = head; while (at !== null) { n += 1; at = at.next; } return n; }
        function insert(tree: mut Tree | null, value: int): void {
            if (tree === null) { tree = { value, left: null, right: null }; return; }
            if (value < tree.value) { insert(mut tree.left, value); } else { insert(mut tree.right, value); }
        }
        function collect(tree: Tree | null, out: mut int[]): void {
            if (tree !== null) { collect(tree.left, mut out); out.push(tree.value); collect(tree.right, mut out); }
        }
        function find(items: Item[], value: int): Item | null {
            for (const item of items) { if (item.value === value) { return item.clone(); } }
            return null;
        }
    `)).toEqual(["6", "4", "31", "21", "10", "1 2 2 5 8 9 ", "true", "4", "true", "true", "false", "2"])
}, slow)

test.concurrent("freeing a very long list does not run out of stack", async () => {
    const source = `type Item = { value: int; next: Item | null };
        type Node = { children: Node[] };
        type Expr = { kind: "end" } | { kind: "not"; of: Expr };
        ${main(`
            let head: Item | null = null;
            for (const i of range(0, 2000000)) { head = { value: i, next: head }; }
            head = null; print("list");
            let node: Node = { children: [] };
            for (const i of range(0, 2000000)) { let up: Node = { children: [] }; up.children.push(own node); node = up; }
            node = { children: [] }; print("tree");
            let e: Expr = { kind: "end" };
            for (const i of range(0, 2000000)) { e = { kind: "not", of: e }; }
            e = { kind: "end" }; print("union");`)}`
    expect(await execute("long", source, "release")).toEqual({ out: "list\ntree\nunion\n", err: "", code: 0 })
}, slow)

test.concurrent("unions, choices and switch", async () => {
    expect(await lines("unions", `
        const shapes: Shape[] = [{ kind: "circle", radius: 1.0 }, { kind: "square", size: 2 }, { kind: "dot" }];
        for (const s of shapes) { print(\`\${s.kind} \${area(s)} \${name(s)}\`); }
        let color: Color = "red"; print(color); color = next(color); print(color); print(color === "blue");
        const expr: Expr = { kind: "add", left: { kind: "num", value: 2 }, right: { kind: "neg", of: { kind: "num", value: 5 } } };
        print(evaluate(expr));
        const copy = expr.clone(); print(evaluate(copy));
        for (const i of range(0, 5)) {
            switch (i) { case 0: case 1: print("low"); break; case 3: break; default: if (i === 4) { break; } print("other"); }
        }
        switch ("b") { case "a": print("a"); break; case "b": print("b"); break; default: print("?"); }
        for (const i of range(0, 3)) { switch (i) { case 1: continue; default: print(i); } }
    `, `
        type Shape = { kind: "circle"; radius: float } | { kind: "square"; size: float } | { kind: "dot" };
        type Color = "red" | "blue";
        type Expr = { kind: "num"; value: int } | { kind: "add"; left: Expr; right: Expr } | { kind: "neg"; of: Expr };
        function area(shape: Shape): float {
            switch (shape.kind) {
                case "circle": return 3.0 * shape.radius * shape.radius;
                case "square": return shape.size * shape.size;
                case "dot": return 0;
            }
        }
        function name(shape: Shape): string {
            if (shape.kind === "circle") { return \`c\${shape.radius}\`; }
            if (shape.kind !== "square") { return "dot"; }
            return \`s\${shape.size}\`;
        }
        function next(color: Color): Color { switch (color) { case "red": return "blue"; case "blue": return "red"; } }
        function evaluate(e: Expr): int {
            switch (e.kind) {
                case "num": return e.value;
                case "add": return evaluate(e.left) + evaluate(e.right);
                case "neg": return -evaluate(e.of);
            }
        }
    `)).toEqual(["circle 3 c1", "square 4 s2", "dot 0 dot", "red", "blue", "true", "-3", "-3", "low", "low", "other", "b", "0", "2"])
}, slow)

test.concurrent("errors: throw, try and catch", async () => {
    expect(await lines("failures", `
        print(port("80") catch 1); print(port("x") catch 1); print(port("99999") catch 2);
        for (const t of ["7", "x", "70000"]) {
            const p = port(t) catch (error) {
                switch (error.kind) { case "parse": print(\`not a number: \${error.text}\`); break; case "range": print(\`too big: \${error.value}\`); break; }
                continue;
            };
            print(p);
        }
        both("1", "2") catch (e) { print("no"); }
        both("1", "b") catch (e) { print(e.kind); }
        const text = readFile("does-not-exist") catch (error) { print(\`\${error.path} \${error.message}\`); return; };
        print(text);
    `, `
        type RangeError = { kind: "range"; value: int };
        function port(text: string): int throws ParseError | RangeError {
            const n = try parseInt(text);
            if (n > 65535) { throw { kind: "range", value: n }; }
            return n;
        }
        function both(a: string, b: string): void throws RangeError | ParseError { print((try port(a)) + try port(b)); }
    `)).toEqual(["80", "1", "2", "7", "not a number: x", "too big: 70000", "3", "parse", "does-not-exist not found"])
}, slow)

test.concurrent("arrays, maps and functions as values", async () => {
    expect(await lines("collections", `
        let users: User[] = [{ name: "B", age: 2 }, { name: "A", age: 3 }, { name: "C", age: 2 }];
        sort(mut users, byAge); let names = ""; for (const u of users) { names += u.name; } print(names);
        let n = [3, 1, 2]; sort(mut n); print(n[0]); print(n.length); n.insert(1, 9); print(n.remove(0)); print(n[0]);
        swap(mut n, 0, n.length - 1); print(n[0]); n.reverse(); print(n[0]); print(n.includes(2)); print(n.indexOf(77) === null);
        const last = n.pop(); if (last !== null) { print(last); }
        n.push(n.length); n.append([4, 5]); print(n.slice(1).length); n.clear(); print(n.length);
        let grid = filled(2, filled(3, 0)); grid[1][2] = 5; grid[1][2] += 1; print(grid[1][2] + grid[0][2]);
        let counts: Map<string, int> = new Map();
        for (const w of "b a b c b".split(" ")) { const old = counts.get(w); if (old === null) { counts.set(w, 1); } else { counts.set(w, old + 1); } }
        for (const k of counts.keys()) { const v = counts.get(k); if (v !== null) { print(\`\${k}=\${v}\`); } }
        print(counts.size); print(counts.has("a")); print(counts.delete("a")); print(counts.has("a")); print(counts.size);
        let groups = new Map<int, User[]>();
        for (const u of users) { let list = groups.take(u.age) ; if (list === null) { groups.set(u.age, [u.clone()]); } else { list.push(u.clone()); groups.set(u.age, own list); } }
        const two = groups.get(2); if (two !== null) { print(two.length); print(two[1].name); }
        const f: (a: User, b: User) => int = byAge; print(f(users[0], users[2]));
        print(apply(double, 4)); const op: Op = { run: double }; print(op.run(8));
        let words = ["pear", "fig"]; sort(mut words); print(words.join(","));
        let fs = [2.5, -1.0]; sort(mut fs); print(fs[0]);
    `, `
        type User = { name: string; age: int };
        type Op = { run: (a: int) => int };
        function byAge(a: User, b: User): int { return a.age - b.age; }
        function double(n: int): int { return n * 2; }
        function apply(f: (n: int) => int, n: int): int { return f(f(n)); }
    `)).toEqual(["BCA", "1", "3", "1", "9", "3", "9", "true", "true", "3", "4", "0", "6", "b=3", "a=1", "c=1", "3", "true", "true", "false", "2", "2", "C", "-1", "16", "16", "fig,pear", "-1"])
}, slow)

test.concurrent("text as bytes and characters", async () => {
    expect(await lines("bytes", `
        const t = "héllo {x}"; print(t.length); print(t[0] === "h"); print(t.characters().length); print(t.slice(0, 1)); print(t.slice(3));
        print(t.indexOf("x")  === 9); print("a,b,,c".split(",").length); print("  hi ".trim()); print("Ab".toUpperCase() + "Ab".toLowerCase());
        print("ab".repeat(3)); print("7".padStart(3, "0")); print("a-b-c".replaceAll("-", "+")); print("abc".startsWith("ab")); print("abc".endsWith("ab"));
        const back = textFromBytes("ok".bytes()); if (back !== null) { print(back); }
        let i = 0; while (i < t.length && t[i] !== " ") { i += 1; } print(i);
        switch (t[7]) { case "{": print("open"); break; default: print("no"); }
        print(Math.sqrt(16.0)); print(Math.max(3, 7)); print(Math.abs(-2)); print(Math.round(2.5)); print(Math.min(1.5, 2)); print(Math.floor(-1.5));
        print(parseFloat("2.5") catch 0);
    `)).toEqual(["10", "true", "9", "h", "llo {x}", "false", "4", "hi", "ABab", "ababab", "007", "a+b+c", "true", "false", "ok", "6", "open", "4", "7", "2", "3", "1.5", "-2", "2.5"])
}, slow)

test.concurrent("programs stop with a clear error instead of reading other memory", async () => {
    for (const [i, [body, code]] of ([
        ["let a = [1]; let i = 1; print(a[i]);", "L0605"],
        ["let a = [1]; let i = -1; a[i] = 2;", "L0605"],
        ['print("é".slice(1));', "L0606"],
        ["assert(1 === 2);", "L0609"],
    ] as const).entries()) {
        for (const mode of ["run", "release"] as const) {
            const r = await execute(`safe-${i}`, main(body), mode)
            expect(r.err).toStartWith(`error ${code}: `)
            expect(r.err).toContain("main.loha:2:")
            expect(r.code).toBe(1)
        }
    }
}, slow)

test.concurrent("Map agrees with a plain list through many random changes", async () => {
    expect(await lines("map-model", `
        let map = new Map<string, int>(); let names: string[] = []; let amounts: int[] = []; let seed = 1;
        for (const i of range(0, 20000)) {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            const key = \`key \${(seed >> 8) % 90}\`;
            let at = -1;
            const found = names.indexOf(key);
            if (found !== null) { at = found; }
            assert(map.has(key) === (at >= 0));
            if ((seed >> 20) % 3 === 0) {
                const taken = map.take(key);
                if (taken === null) { assert(at < 0); } else { assert(taken === amounts[at]); names.remove(at); amounts.remove(at); }
            } else {
                map.set(key, i);
                if (at < 0) { names.push(key); amounts.push(i); } else { amounts[at] = i; }
            }
            assert(map.size === names.length);
        }
        assert(map.keys().join(",") === names.join(","));
        for (const i of range(0, names.length)) { assert(map.get(names[i]) === amounts[i]); }
        const second = map.clone(); map.clear(); assert(map.size === 0 && !map.has(names[0])); assert(second.size === names.length);
        map.set("new", 1); print(map.keys().join(","));
    `)).toEqual(["new"])
}, slow)

test.concurrent("a Map protects itself against keys that all land in one place", async () => {
    // A hash that always gives the same answer stands in for someone who worked out bad keys.
    const { rust } = compile("main.loha", files(main(`
        let map = new Map<int, int>();
        for (const i of range(0, 50000)) { map.set(i, i * 2); }
        for (const i of range(0, 50000)) { assert(map.get(i) === i * 2); }
        print(map.size);`)), { checked: true })
    const weak = rust!.replace("key.hash(&mut q); q.finish()", "7")
    expect(weak).not.toBe(rust!)
    const built = await buildRust(weak, "weak-map", "run", join(import.meta.dir, "..", ".loha-build", "tests"))
    if (!built.ok) throw new Error(built.error)
    const start = performance.now()
    expect(Bun.spawnSync([built.program]).stdout.toString().trim()).toBe("50000")
    // Without the protection, this takes 50,000 times 25,000 steps, twice.
    expect(performance.now() - start).toBeLessThan(2000)
}, slow)

test.concurrent("short and long text behave the same", async () => {
    expect(await lines("short-text", `
        for (const n of range(18, 27)) {
            let a = "é" + "x".repeat(n - 2); const b = a; a += "y"; a += \`\${n}\`; a += b.slice(2, 3) + "z"; a += a;
            assert(b.length === n && a.length === (n + 5) * 2); assert(a.startsWith(b) && a > b && a !== b);
            assert(a === \`\${b}y\${n}xz\${b}y\${n}xz\`); assert(b.toUpperCase().toLowerCase() === b);
        }
        print("ok");
    `)).toEqual(["ok"])
}, slow)

test.concurrent("fields that several parts of a union share", async () => {
    const before = `type Node = { kind: "num"; line: int; note: string; tags: int[] } | { kind: "neg"; line: int; note: string; inner: Node } | { kind: "end"; line: int; note: int };
        function where(n: Node): int { return n.line; }
        function note(n: Node): string { switch (n.kind) { case "num": case "neg": return "x"; case "end": return ""; } }
        function move(n: mut Node): void { n.line += 10; n.line = n.line * 2; }`
    expect(await lines("shared", `let n: Node = { kind: "neg", line: 3, note: "a", inner: { kind: "end", line: 4, note: 1 } };
        move(mut n); print(where(n)); print(note(n)); if (n.kind === "neg") { print(n.inner.line + n.line); }`, before)).toEqual(["26", "x", "30"])
    const type = "type T = { kind: \"a\"; x: int; l: int[] } | { kind: \"b\"; x: string; l: int[] };"
    expect(codes(`${type} function f(t: T): void { const a = t.x; } function main(): void { }`)).toEqual(["L0424"])
    expect(codes(`${type} function f(t: own T): int[] { return own t.l; } function main(): void { }`)).toEqual(["L0302"])
    expect(codes(`${type} function g(a: mut int[], b: int[]): void { } function f(t: mut T): void { g(mut t.l, t.l); } function main(): void { }`)).toEqual(["L0306"])
}, slow)

test.concurrent("too many calls stop with an error in every build", async () => {
    const source = "function f(n: int): int { return g(n) + 1; }\nfunction g(n: int): int { return f(n + 1) + 1; }\nfunction main(): void { print(f(0)); }"
    for (const mode of ["run", "release"] as const) {
        const r = await execute("calls", source, mode)
        expect(r.err).toMatch(/^error L0610: too many calls inside each other\n  main.loha:[12]:10\n/)
        expect(r.code).toBe(1)
    }
    const r = await execute("calls-test", `function f(n: int): int ensures result > 0 { return f(n) + 1; } test "after" { assert(true); } function main(): void { }`, "test")
    expect(r.out).toContain("ok      after")
    expect(r.out).toContain("error L0610")
}, slow)

test.concurrent("a declaration can use the name of a built-in function", async () => {
    expect(await lines("shadow", "const now = load(1); print(now); { const sort = 2; print(sort); }", "function load(n: int): int { return n + 1; }")).toEqual(["2", "2"])
    expect(codes("function print(a: int): void { } function main(): void { }")).toEqual(["L0402"])
}, slow)

test.concurrent("ownership mistakes", async () => {
    const before = `type User = { name: string; tags: string[] };
        function make(): User { return { name: "a", tags: [] }; }
        function save(user: own User): void { }
        function change(user: mut User): int { return 1; }
        function two(a: mut User, b: User): void { }
        function fill(a: mut string[], b: string[]): void { }
    `
    const cases: [string, string[]][] = [
        ["const u = make(); save(own u); print(u.name);", ["L0301"]],
        ["const u = make(); if (true) { save(own u); } print(u.name);", ["L0301"]],
        ["const u = make(); if (true) { save(own u); return; } print(u.name);", []],
        ["const u = make(); while (true) { save(own u); }", ["L0301"]],
        ["const u = make(); while (true) { save(own u); break; }", []],
        ["let u = make(); while (true) { save(own u); u = make(); }", []],
        ["let u = make(); for (const t of u.tags) { u.tags.push(t); }", ["L0305"]],
        ["let u = make(); for (const t of u.tags) { u.tags.clear(); break; }", []],
        ["let u = make(); const t = u.tags; u.name = t.join(u.name); print(t.length);", ["L0305"]],
        ["let u = make(); const t = u.tags; save(own u); print(t.length);", ["L0305"]],
        ["let u = make(); two(mut u, u);", ["L0306"]],
        ["let u = make(); fill(mut u.tags, u.tags);", ["L0306"]],
        ["let u = make(); print(u.name + `${change(mut u)}`);", ["L0306"]],
        ["let u = make(); print(`${u.name}${change(mut u)}`);", ["L0306"]],
        ["let u = make(); u.tags.push(u.name); u.tags.push(`${u.tags.length}`);", []],
        ["let u = make(); let n = 0; n += change(mut u) + u.tags.length;", []],
        ["let n = 1; n += change(mut n);", ["L0403"]],
        ["let list: User[] = []; let look = make().clone(); { const u = make(); list.push(own u); } print(look.name);", []],
        ["const holder = [make()]; let look = holder[0]; { const inner = [make()]; look = inner[0]; } print(look.name);", ["L0305"]],
        ["const holder = [make()]; save(own holder[0]);", ["L0302"]],
        ["const holder = [make()]; save(holder[0].clone());", []],
        ["const u = make(); const v = own u.tags; print(u.name);", ["L0301"]],
        ["const u = make(); u.name = \"b\";", ["L0409"]],
        ["const u = make(); change(mut u);", ["L0409"]],
        ["let u = make(); change(u);", ["L0303"]],
        ["let u = make(); const w: User | null = u; print(u.name);", ["L0301"]],
        ["const a = make(); const b = [a]; print(a.name);", ["L0301"]],
        ["const u = make(); const f = true && change(mut u) === 1;", ["L0409"]],
    ]
    for (const [body, wanted] of cases) expect({ body, codes: codes(before + main(body)) }).toEqual({ body, codes: wanted })
})

test.concurrent("what a check proves is forgotten when it may no longer be true", async () => {
    const before = `type Item = { value: int; next: Item | null };
        function make(): Item | null { return null; }
        function change(item: mut Item | null): void { item = null; }
    `
    const cases: [string, string[]][] = [
        ["const a = make(); if (a !== null && a.value > 1) { print(a.value); }", []],
        ["const a = make(); if (a !== null || a.value > 1) { }", ["L0420"]],
        ["const a = make(); if (a === null || a.value > 1) { }", []],
        ["let a = make(); if (a !== null) { change(mut a); print(a.value); }", ["L0420"]],
        ["let a = make(); if (a !== null) { a = make(); print(a.value); }", ["L0420"]],
        ["let a = make(); if (a !== null) { while (true) { print(a.value); a = make(); } }", ["L0420"]],
        ["let a = make(); if (a === null) { a = { value: 1, next: null }; } print(a.value);", []],
        ["let a = make(); while (a === null) { a = make(); } print(a.value);", []],
        ["let a = make(); while (a === null) { break; } print(a.value);", ["L0420"]],
        ["let a = make(); if (a !== null && a.next !== null) { print(a.next.value); a.next = null; print(a.next.value); }", ["L0420"]],
    ]
    for (const [body, wanted] of cases) expect({ body, codes: codes(before + main(body)) }).toEqual({ body, codes: wanted })
})
