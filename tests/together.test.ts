/**
 * Features used together. Every case here was once accepted and then went
 * wrong, or was refused without a reason. See docs/TESTING-PLAN.md.
 */
import { describe, expect, test } from "bun:test"
import { codes, execute, main } from "./helpers"

const slow = 60_000
const declarations = `
    type P = { name: string; n: int; items: string[] };
    type S = { kind: "a"; n: int } | { kind: "b"; t: string };
    type C = "r" | "g";
    function p(n: int): int { print(n); return n; }
    function next(n: mut int): int { n += 1; return n - 1; }
    function clear(x: mut int | null): boolean { x = null; return true; }
    function flip(s: mut S): boolean { s = { kind: "b", t: "" }; return true; }
    function yes(): boolean { return true; }
    function make(name: string): P { return { name, n: 1, items: ["i"] }; }
    function many(): P[] { return [make("x"), make("y")]; }
    function eat(u: own P): void { print(u.name); }
    function add(t: mut P, u: P): void { t.n += u.n; t.name += u.name; }
`

describe("a change cancels what was known before", () => {
    const cases: [string, string][] = [
        ["right of &&", "let x: int | null = 5; if (x !== null && clear(mut x)) { print(x); }"],
        ["right of ||", "let x: int | null = 5; if (x === null || clear(mut x)) { print(1); } else { print(x); }"],
        ["may have happened after &&", "let x: int | null = 5; const ok = yes() && clear(mut x); print(ok); print(x);"],
        ["may have happened after ||", "let x: int | null = 5; const ok = yes() || clear(mut x); print(ok); print(x);"],
        ["deeper inside", "let x: int | null = 5; if ((x !== null && yes()) && (yes() || clear(mut x))) { print(x); }"],
        ["in a while condition", "let x: int | null = 5; while (x !== null && clear(mut x)) { print(x); }"],
        ["in an assert", "let x: int | null = 5; assert(x !== null && clear(mut x)); print(x);"],
        ["an early break", "let x: int | null = 5; switch (p(1)) { case 1: if (yes()) { x = null; break; } x = 5; break; default: x = 6; } print(x);"],
    ]
    for (const [name, body] of cases) test(name, () => expect(codes(`${declarations}${main(body)}`)).toEqual(["L0420"]))
    test("the kind of a union", () => {
        expect(codes(`${declarations}${main('let s: S = { kind: "a", n: 1 }; if (s.kind === "a" && flip(mut s)) { print(s.n); }')}`)).toEqual(["L0424"])
    })
    test("what is still certain stays known", () => {
        const body = `
            let x: int | null = p(1); let y: int | null = p(2); let s: S = { kind: "a", n: 1 };
            if (x !== null && y !== null && clear(mut y)) { print(x + 1); }
            if (x === null || yes()) { print(1); } else { print(x + 1); }
            if (!(x === null || !yes())) { print(x + 1); }
            flip(mut s); if (s.kind === "b" && yes()) { print(s.t); }
            switch (p(1)) { case 1: if (yes()) { break; } x = 3; break; default: return; }`
        expect(codes(`${declarations}${main(body)}`)).toEqual([])
    })
})

/** What a program prints, in both kinds of build. */
const prints: [string, string, string[]][] = [
    ["+= after a check for null", `
        let x: int | null = p(1); x += 1; if (x !== null) { x += 1; x *= 2; } print(x === 6);
        let t: string | null = "a"; t += "b"; t += \`\${p(3)}\`; t += t; print(t);
        let l: (int | null)[] = [1]; print(l.length);`, ["1", "true", "3", "ab3ab3", "1"]],
    ["+= on a field after a check", `
        let q: Q = { n: 1, s: "a", in: { n: 2, s: "b", in: null } };
        if (q.n !== null && q.s !== null) { q.n += 5; q.s += "z"; print(q.n); print(q.s); }
        if (q.in !== null && q.in.n !== null) { q.in.n -= 1; print(q.in.n); }`, ["6", "az", "1"]],
    ["exit after giving away", `
        const u = make("u"); if (args(9)) { eat(own u); exit(1); } print(u.name);
        const v = make("v"); switch (p(2)) { case 1: eat(own v); exit(1); break; default: print(v.name); }`, ["u", "2", "v"]],
    ["a value without a name next to a change", `
        let t = make("t"); add(mut t, many()[0]); add(mut t, many()[p(1)]); add(mut t, wrap().inner); print(\`\${t.n} \${t.name}\`);
        show(mut t, maps().get("a")); show(mut t, maps().get("b")); show(mut t, wrap().inner);`, ["1", "4 txyw", "w", "none", "w"]],
    ["changing a text through a view of itself", `
        let t = make("t"); double(mut t); print(t.name);
        let l = [make("a"), make("b")]; l[0].name += l[0].name; l[0].name += l[1].name; l[0].name += \`\${l[0].name}!\`; print(l[0].name);
        const v = l[1]; l[1].name += v.name + v.name; print(l[1].name);`, ["tttt?", "aabaab!", "bbb"]],
    ["pop and take where null is a value", `
        let a: (int | null)[] = [1, null]; print(a.pop() === null); const x = a.pop(); print(x === 1); print(a.pop() === null);
        let b: (P | null)[] = [null, make("b")]; const y = b.pop(); if (y !== null) { print(y.name); } print(b.pop() === null); print(b.length);
        let c: (T | null)[] = [null, { next: null }]; const z = c.pop(); print(z !== null); print(c.pop() === null); print(c.pop() === null);`, ["true", "true", "true", "b", "true", "0", "true", "true", "true"]],
    ["comparing with the result of a change", `
        let c: C = "r"; print(c === change(mut c)); print(c === change(mut c));
        let b = true; print(b === turn(mut b)); let x: int | null = p(1); print(x === null || yes()); print(both(x, clear(mut x)));`, ["false", "true", "false", "1", "true", "true"]],
    ["positions go from left to right", `
        let n = 0; const g = [[1, 2], [3, 4]]; print(g[next(mut n)][next(mut n)]);
        n = 0; print([[1, 2], [3, 4]][next(mut n)][next(mut n)]);
        let l = [0, 0, 0]; l[p(0)] = p(1); l[p(1)] += p(2); print(l[0] + l[1]);
        let i = 0; l[i] = next(mut i); l[i] += next(mut i) * 10; print(\`\${l[0]} \${l[1]} \${i}\`);
        let t = [["a"], ["b"]]; t[p(1)][p(0)] += \`\${p(5)}\`; print(t[1][0]); t[p(0)][p(0)] = "z"; print(t[0][0]);`,
        ["2", "2", "0", "1", "1", "2", "3", "0 12 2", "1", "0", "5", "b5", "0", "0", "z"]],
    ["arguments go from left to right", `
        const l = many(); let n = 0; let m = 0;
        two(l[next(mut n)], mut m, next(mut n)); two(l[n - 1], mut n, n); three(mut n, l[n - 4]);
        let g = [[1], [2]]; n = 0; g[next(mut n)].push(next(mut n)); print(g[0][1]); print(n);
        n = 0; two(many()[next(mut n)], mut m, next(mut n)); two(wrapAll().list[next(mut n) - 2], mut m, n);`,
        ["x 1", "y 2", "y", "1", "2", "x 1", "x 3"]],
    ["constants with every operator", `
        print(A); print(B); print(D); print(E); print(F); print(G); print(H);`,
        ["16", "true", "255", "a 16 true", "-8", "false", "3"]],
    ["numbers print as in TypeScript", `
        print(-0.0); print(\`\${0.0 * -1.0}\`); print(1e21); print(123456789012345680000.0); print(1.5e300); print(0.000001); print(0.0000015); print(-1e-7);
        const f: float32 = 1e-7; print(f); print(1.0 / -0.0);`,
        ["0", "0", "1e+21", "123456789012345680000", "1.5e+300", "0.000001", "0.0000015", "-1e-7", "1e-7", "-Infinity"]],
    ["names and lists after a check", `
        let own = [5]; print(own[0]); let mut = [6]; print(mut[0]); own[0] = 7; print(own[0]);
        const s: S = { kind: "a", n: 1 }; if (s.kind === "a") { let l = [s.clone()]; l.push({ kind: "b", t: "t" }); print(l.length); }
        let x: int | null = p(1); if (x !== null) { while (yes()) { let x = 0; x = 2; if (x === 2) { break; } } print(x + 1); }`,
        ["5", "6", "7", "2", "1", "2"]],
]
const extra = `
    type Q = { n: int | null; s: string | null; in: Q | null };
    type T = { next: T | null };
    type W = { inner: P };
    type L = { list: P[] };
    const A = 1 << 4; const B = 1 < 2 && "a" !== "b"; const D: uint8 = ~0; const E = \`a \${A} \${B}\`; const F = -16 >> 1; const G = !B || A === 3; const H = 7 & 3 | 0 ^ 0;
    function args(n: int): boolean { return n < 0; }
    function wrap(): W { return { inner: make("w") }; }
    function wrapAll(): L { return { list: many() }; }
    function maps(): Map<string, P> { let m = new Map<string, P>(); m.set("a", make("w")); return m; }
    function show(t: mut P, u: P | null): void { t.n += 1; if (u === null) { print("none"); return; } print(u.name); }
    function double(t: mut P): void { const v = t; t.name += v.name; const w = t; t.name += \`\${w.name}?\`; }
    function change(c: mut C): C { c = "g"; return "g"; }
    function turn(b: mut boolean): boolean { b = !b; return b; }
    function both(x: int | null, y: boolean): boolean { return x !== null && y; }
    function two(u: P, m: mut int, n: int): void { print(\`\${u.name} \${n}\`); m += 3; }
    function three(m: mut int, u: P): void { print(u.name); m = 0; }
`
prints.forEach(([name, body, wanted], i) => {
    test.concurrent(name, async () => {
        const source = `${declarations}${extra}${main(body)}`
        for (const mode of ["run", "release"] as const) {
            expect(await execute(`together-${i}`, source, mode)).toEqual({ out: wanted.map((l) => `${l}\n`).join(""), err: "", code: 0 })
        }
    }, slow)
})

test("a view cannot outlive a list without a name", () => {
    const loop = (after: string, inside = "best = u;") => codes(`${declarations}${main(`const l = many(); let best = l[0]; for (const u of many()) { ${inside} } ${after}`)}`)
    expect(loop("print(best.name);")).toEqual(["L0305"])
    expect(loop("print(best.name);", "const v = u; best = v; break;")).toEqual(["L0305"])
    expect(loop("best = l[1]; print(best.name);")).toEqual([])
    expect(loop("print(l[0].name);", "best = u; print(best.name);")).toEqual([])
})

test("a place that its own position changes", () => {
    const f = "function f(g: mut int[][]): int { g = [[1]]; return 0; }"
    expect(codes(`${f}${main("let g = [[1]]; print(g[0][f(mut g)]);")}`)).toEqual(["L0306"])
    expect(codes(`${f}${main("let g = [[1]]; g[0][0] = f(mut g);")}`)).toEqual(["L0306"])
    expect(codes(`${f}${main("let g = [[1]]; let n = 0; n = f(mut g); g[0][0] = n; g[0] = [f(mut g)];")}`)).toEqual([])
})

test("null in front of the first item", () => {
    expect(codes(main("const a = [null, 5];"))).toEqual(codes(main("const a = [5, null];")))
    expect(codes(main("const a: (int | null)[] = [null, 5]; const b = [null, a[0], 5]; print(b.length);"))).toEqual([])
})

test("code that goes too deep gets an error", () => {
    const many = (open: string, close: string, n: number) => open.repeat(n) + close.repeat(n)
    const deep = [
        main(`print(${"(".repeat(20_000)}1${")".repeat(20_000)});`),
        main(many("{", "}", 20_000)),
        main(`const a = ${"!".repeat(20_000)}true;`),
        main(`const a = ${many("[", "]", 20_000)};`),
        main(`if (true) { }${" else if (true) { }".repeat(20_000)}`),
        `function f(x: int${"[]".repeat(200)}): void { }\n${main("")}`,
        `function f(x: ${"(".repeat(20_000)}int${")".repeat(20_000)}): void { }\n${main("")}`,
        main(`print(1${" + 1".repeat(20_000)});`),
        main(`let a = [1]; a${"[0]".repeat(20_000)};`),
    ]
    for (const source of deep) expect(codes(source)[0]).toBe("L0115")
})

test.concurrent("the deepest code that is allowed also builds", async () => {
    const source = `function f(x: int${"[]".repeat(16)}): int { return x.length; }\n${main(`
        print(${"(".repeat(90)}1${")".repeat(90)}); print(f([]));
        print(1${" + 1".repeat(400)}); print("a"${' + "b"'.repeat(400)} === "a");
        ${"{".repeat(90)}${"}".repeat(90)}
        const x = p(400); if (x === 0) { print(0); }${Array.from({ length: 400 }, (_, i) => ` else if (x === ${i + 1}) { print(${i}); }`).join("")}`)}`
    expect((await execute("deepest", `${declarations}${source}`)).out).toBe("1\n0\n401\nfalse\n400\n399\n")
}, slow)

test.concurrent("asking for too much room is a Loha error", async () => {
    const cases: [string, string][] = [['let n = 4611686018427387904; print("ab".repeat(n * 1).length);', "L0611"], ["let n = 4611686018427387904; print(filled(n, 0).length);", "L0611"], ['let n = 4611686018427387904; print("a".padStart(n).length);', "L0611"]]
    for (const [i, [body, code]] of cases.entries()) {
        const result = await execute(`room-${i}`, main(body))
        expect(result.code).toBe(1)
        expect(result.err).toStartWith(`error ${code}: `)
    }
}, slow)

test.concurrent("a test that calls exit fails, and the others still run", async () => {
    const result = await execute("exit-in-test", 'test "one" { exit(0); }\ntest "two" { assert(false); }\ntest "three" { assert(true); }', "test")
    expect(result.code).toBe(1)
    expect(result.out).toContain("failed  one")
    expect(result.out).toContain("failed  two")
    expect(result.out).toContain("1 passed, 2 failed")
}, slow)

describe("the compiler stays fast", () => {
    const time = (source: string) => {
        const start = performance.now()
        codes(source)
        return performance.now() - start
    }
    test("loops inside each other", () => {
        const n = 20
        const body = `let l = [[1]]; const c = l.length; ${Array.from({ length: n }, (_, i) => `let v${i} = l[0]; while (c > 5) { print(v${i}.length); v${i} = l[0];`).join(" ")} l.push([2]); ${"}".repeat(n)}`
        expect(time(main(body))).toBeLessThan(3000)
    })
    test("calls through fields in a row", () => {
        const source = `type O = { f: (n: int) => O2 };\ntype O2 = { g: (n: int) => O };\nfunction a(n: int): O2 { return { g: b }; }\nfunction b(n: int): O { return { f: a }; }\n${main(`const o = b(1); const r = o${".f(1).g(1)".repeat(12)};`)}`
        expect(time(source)).toBeLessThan(3000)
    })
})

test("joined text is one step, however many parts it has", () => {
    // Found by the nightly run on December 30, 2026: Rust showed an error.
    const chg = "function chg(p: mut P): int { p.n += 1; return p.n; }"
    const wrong = [
        'print(("" + p.name) + `${chg(mut p)}`);',
        'print("x" + p.name + `${chg(mut p)}`);',
        'print("x" + (p.name + ("y" + `${chg(mut p)}`)));',
        'let t = "a"; t += "x" + p.name + `${chg(mut p)}`; print(t);',
        'print(("x" + p.name + `${chg(mut p)}`) === "a");',
    ]
    for (const body of wrong) expect({ body, codes: codes(`${declarations}${chg}${main(`let p = make("n"); ${body}`)}`) }).toEqual({ body, codes: ["L0306"] })
    // Nothing looks at `p` any more, or not yet, when it changes.
    const right = ['print("x" + `${p.n}` + `${chg(mut p)}`);', 'print("x" + `${chg(mut p)}` + p.name);', 'print("x" + `${p.name}` + `${chg(mut p)}`);']
    for (const body of right) expect({ body, codes: codes(`${declarations}${chg}${main(`let p = make("n"); ${body}`)}`) }).toEqual({ body, codes: [] })
})

test("joined text with a change in it", async () => {
    const chg = "function chg(p: mut P): int { p.n += 1; return p.n; }"
    const body = 'let p = make("n"); print("x" + `${p.n}` + `${chg(mut p)}` + p.name); print("x" + `${p.name}` + `${chg(mut p)}`);'
    expect((await execute("together-joined", `${declarations}${chg}${main(body)}`)).out).toBe("x12n\nxn3\n")
}, slow)
