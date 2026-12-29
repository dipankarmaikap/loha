/**
 * Small random programs with conditions, loops and early exits. When the
 * checker accepts one, a JavaScript version of it looks for a `null`, a wrong
 * `kind`, a moved value or an old view where the checker says there is none.
 * It needs no `rustc`, so it tries hundreds of programs a second.
 *
 *     bun tests/flow.ts [seconds] [seed]
 *
 * Every program uses only a few kinds of statements, chosen at random. Always
 * mixing all of them hides bugs that need the same thing a few times. In each
 * piece of code `l` is the Loha text and `j` the JavaScript text.
 */
import { analyze } from "../src/compiler/compile"

let s = Number(process.argv[3] ?? 1)
/** A random whole number below n. */
const r = (n: number) => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % n
}
const pick = <T>(a: T[]) => a[r(a.length)]!
/** The kinds of statements, blocks and conditions in this program, and which nullable place it uses. */
let on: number[] = [],
    on2: number[] = [],
    on3: number[] = [],
    swx = 0
type C = { k: "a"; l: string; j: string } | { k: "!"; a: C } | { k: "&&" | "||"; a: C; b: C }
type St =
    | { k: "s"; l: string; j: string }
    | { k: "if"; c: C; a: St[]; b: St[] | null }
    | { k: "while"; c: C; a: St[] }
    | { k: "for"; a: St[] }
    | { k: "switch"; a: St[]; b: St[] }
    | { k: "catch"; a: St[] }
    | { k: "ks"; a: St[]; b: St[] }
    | { k: "block" | "each"; a: St[] }
const X = [
    ["x", "x.v"],
    ["p.o", "p.v.o"],
] as const
const PRE = `type P = { o: int | null; z: int };\ntype S = { kind: "a"; n: int } | { kind: "b"; t: string };\ntype U = { l: int[] };\ntype E = { kind: "e" };\nfunction coin(): boolean { return true; }\nfunction clr(x: mut int | null): boolean { x = null; return coin(); }\nfunction clp(p: mut P): boolean { p.o = null; return coin(); }\nfunction flip(s: mut S): boolean { s = { kind: "b", t: "" }; return coin(); }\nfunction f(): int | null { return null; }\nfunction mp(): P { return { o: null, z: 1 }; }\nfunction ms(): S { return { kind: "a", n: 1 }; }\nfunction mu(): U { return { l: [1] }; }\nfunction mus(): U[] { return [mu(), mu()]; }\nfunction need(n: int): boolean { return coin(); }\nfunction eat(u: own U): boolean { return coin(); }\nfunction see(u: U): boolean { return coin(); }\nfunction seel(l: int[]): boolean { return coin(); }\nfunction fail(): void throws E { throw { kind: "e" }; }\n`
const atom = (): C => {
    const a = (l: string, j: string): C => ({ k: "a", l, j })
    const [l, j] = pick([...X])
    switch (pick(on3)) {
        case 0:
        case 1:
            return a(`${l} !== null`, `${j}!==null`)
        case 2:
            return a(`${l} === null`, `${j}===null`)
        case 3:
            return a("coin()", "coin()")
        case 4:
            return a(`clr(mut ${l})`, `(${j}=null,coin())`)
        case 5:
            return a("clp(mut p)", "(p.v.o=null,coin())")
        case 6:
            return a(`s.kind === "a"`, `s.v.kind==="a"`)
        case 7:
            return a(`s.kind !== "a"`, `s.v.kind!=="a"`)
        case 8:
            return a("flip(mut s)", `(s.v={kind:"b",t:""},coin())`)
        case 9:
            return a(`need(${l})`, `need(${j})`)
        default:
            return pick([a("eat(own u)", "eat(u)"), a("see(u)", "see(u)"), a("need(s.n)", "need(s.v.n)")])
    }
}
const cond = (d: number): C =>
    d === 0 || r(5) < 2 ? atom() : r(4) === 0 ? { k: "!", a: cond(d - 1) } : { k: pick(["&&", "||"] as const), a: cond(d - 1), b: cond(d - 1) }
const st = (d: number, loop: boolean, sw: boolean): St => {
    const a = (l: string, j: string): St => ({ k: "s", l, j })
    const [l, j] = X[swx]!
    // Leaving early is where paths are easily forgotten.
    if ((sw || loop) && r(6) === 0) {
        const word = sw || r(2) ? "break;" : "continue;"
        return a(word, word)
    }
    if (d > 0 && r(5) < 2) {
        const b = (L = loop, W = sw) => Array.from({ length: 1 + r(3) }, () => st(d - 1, L, W))
        switch (pick(on2)) {
            case 0:
            case 1:
            case 2:
                return { k: "if", c: cond(2), a: b(), b: r(2) ? b() : null }
            case 3:
                return { k: "while", c: cond(1), a: b(true, true) }
            case 4:
                return { k: "switch", a: b(loop, true), b: b(loop, true) }
            case 5:
                return { k: "catch", a: b() }
            case 6:
                return { k: "ks", a: b(loop, true), b: b(loop, true) }
            case 7:
            case 8:
                return { k: "each", a: b(true, true) }
            default:
                return { k: "for", a: b(true, true) }
        }
    }
    switch (pick(on)) {
        case 0:
            return a(`${l} = null;`, `${j}=null;`)
        case 1:
            return a(`${l} = 1;`, `${j}=1;`)
        case 2:
            return a(`${l} = f();`, `${j}=coin()?1:null;`)
        case 3:
            return a(`clr(mut ${l});`, `${j}=null;`)
        case 4:
        case 5:
        case 6:
            return a(`need(${l});`, `need(${j});`)
        case 7:
            return a("need(s.n);", "need(s.v.n);")
        case 8:
            return a("s = ms();", `s.v=coin()?{kind:"a",n:1}:{kind:"b",t:""};`)
        case 9:
            return a("flip(mut s);", `s.v={kind:"b",t:""};`)
        case 10:
            return a("p = mp();", "p.v={o:null,z:1};")
        case 11:
            return a("eat(own u);", "eat(u);")
        case 12:
            return a("u = mu();", "u.gone=false;u.ver++;")
        case 13:
            return a("see(u);", "see(u);")
        case 14:
            return a("return;", "return;")
        case 15:
            return pick([a("v = u.l;", "see(u);v.ver=u.ver;"), a("see(b);", "if(b.gone)throw new Bad('an item of a list that is gone');")])
        case 16:
            return a("seel(v);", "if(v.ver!==u.ver)throw new Bad('view');")
        case 17:
            return a("exit(1);", "return;")
        case 18:
            return a("b = us[0];", "b.gone=false;b.from=0;")
        default:
            return sw ? a("break;", "break;") : loop ? a("continue;", "continue;") : a(`assert(${l} !== null);`, `if(${j}===null)return;`)
    }
}
const pc = (c: C, i: "l" | "j"): string =>
    c.k === "a" ? (i === "l" ? c.l : `(${c.j})`) : c.k === "!" ? `!(${pc(c.a, i)})` : `(${pc(c.a, i)} ${c.k} ${pc(c.b, i)})`
/** The body as text. In `each`, a view of an item outlives a list that has no name. */
let loops = 0
const ps = (b: St[], i: "l" | "j"): string =>
    b
        .map((x) => {
            switch (x.k) {
                case "s":
                    return x[i]
                case "if":
                    return `if (${pc(x.c, i)}) { ${ps(x.a, i)} }${x.b ? ` else { ${ps(x.b, i)} }` : ""}`
                case "while":
                    return i === "l" ? `while (${pc(x.c, i)}) { ${ps(x.a, i)} }` : `while (tick()&&${pc(x.c, i)}) { ${ps(x.a, i)} }`
                case "for":
                    return i === "l" ? `for (const i of range(0, 3)) { ${ps(x.a, i)} }` : `for (let i=0;i<3;i++) { tick(); ${ps(x.a, i)} }`
                case "each": {
                    const id = ++loops
                    return i === "l"
                        ? `for (const w of mus()) { b = w; ${ps(x.a, i)} }`
                        : `for (let i=0;i<2;i++) { tick(); b.gone=false; b.from=${id}; ${ps(x.a, i)} } if (b.from===${id}) b.gone=true;`
                }
                case "block":
                    return `{ ${ps(x.a, i)} }`
                case "switch": {
                    return i === "l"
                        ? `switch (p.z) { case 1: { ${ps(x.a, i)} } break; default: { ${ps(x.b, i)} } }`
                        : `switch (coin()) { case true: { ${ps(x.a, i)} } break; default: { ${ps(x.b, i)} } }`
                }
                case "ks":
                    return i === "l"
                        ? `switch (s.kind) { case "a": { ${ps(x.a, i)} } break; case "b": { ${ps(x.b, i)} } }`
                        : `switch (s.v.kind) { case "a": { ${ps(x.a, i)} } break; case "b": { ${ps(x.b, i)} } }`
                case "catch":
                    return i === "l" ? `fail() catch (e) { ${ps(x.a, i)} };` : `if (coin()) { ${ps(x.a, i)} }`
            }
        })
        .join(" ")
const loha = (b: St[]) =>
    `${PRE}function main(): void { let x = f(); let p = mp(); let s = ms(); let u = mu(); let v = u.l; const us = mus(); let b = us[0]; ${ps(b, "l")} }`
class Bad extends Error {}
class Long extends Error {}
function unsound(b: St[]): string | null {
    const src = loha(b)
    let ir
    try {
        ir = analyze("m", (f) => (f === "m" ? src : null)).ir
    } catch (e) {
        return "CRASH " + (e as Error).message
    }
    if (ir === null) return null
    const go = new Function(
        "coin",
        "tick",
        "need",
        "eat",
        "see",
        "Bad",
        `let x={v:coin()?1:null},p={v:{o:coin()?1:null,z:1}},s={v:coin()?{kind:"a",n:1}:{kind:"b",t:""}},u={gone:false,ver:0},v={ver:0},b={gone:false,from:0}; ${ps(b, "j")}`,
    )
    for (let t = 0; t < 40; t++) {
        let n = 0
        const coin = () => Math.random() < 0.5
        const tick = () => {
            if (++n > 60) throw new Long()
            return true
        }
        const need = (x: unknown) => {
            if (typeof x !== "number") throw new Bad("null or wrong kind")
            return coin()
        }
        const see = (u: any) => {
            if (u.gone) throw new Bad("moved")
            return coin()
        }
        const eat = (u: any) => {
            see(u)
            u.gone = true
            u.ver++
            return coin()
        }
        try {
            go(coin, tick, need, eat, see, Bad)
        } catch (e) {
            if (e instanceof Bad) return e.message
            if (!(e instanceof Long)) throw new Error((e as Error).message + ps(b, "j"))
        }
    }
    acc++
    return null
}
let acc = 0,
    n = 0
const found = new Map<string, number>()
function shrink(b: St[], why: string): St[] {
    for (let go = true; go;) {
        go = false
        const tryIt = (c: St[]) => {
            for (let k = 0; k < 4; k++) if (unsound(c) === why) return true
            return false
        }
        const edits = (l: St[]): St[][] =>
            l.flatMap((x, i) => {
                const w = (y: St[]) => [...l.slice(0, i), ...y, ...l.slice(i + 1)]
                const o: St[][] = [w([])]
                if ("a" in x && Array.isArray(x.a)) {
                    o.push(w(x.a))
                    for (const e of edits(x.a)) o.push(w([{ ...x, a: e } as St]))
                }
                if ("b" in x && Array.isArray(x.b)) {
                    o.push(w(x.b))
                    if (x.k === "if") o.push(w([{ ...x, b: null }]))
                    for (const e of edits(x.b)) o.push(w([{ ...x, b: e } as St]))
                }
                if ("c" in x) {
                    const c = x.c
                    if (c.k !== "a") {
                        o.push(w([{ ...x, c: c.a } as St]))
                        if ("b" in c) {
                            o.push(w([{ ...x, c: c.b } as St]))
                            if (c.a.k !== "a") o.push(w([{ ...x, c: { ...c, a: c.a.a } } as St]))
                            if (c.b.k !== "a") o.push(w([{ ...x, c: { ...c, b: c.b.a } } as St]))
                        }
                    }
                }
                return o
            })
        for (const c of edits(b))
            if (tryIt(c)) {
                b = c
                go = true
                break
            }
    }
    return b
}
const seconds = Number(process.argv[2] ?? 30)
const end = Date.now() + seconds * 1000
while (Date.now() < end) {
    n++
    swx = r(2)
    on = [...Array.from({ length: 3 + r(3) }, () => r(20)), 19]
    on2 = [...Array.from({ length: 1 + r(2) }, () => r(10)), 0]
    on3 = Array.from({ length: 1 + r(3) }, () => r(11))
    const b = Array.from({ length: 2 + r(4) }, () => st(2, false, false))
    const why = unsound(b)
    if (why === null) continue
    const key = `${why}: ${ps(shrink(b, why), "l")}`
    found.set(key, (found.get(key) ?? 0) + 1)
}
for (const [key] of [...found].sort((a, b) => a[0].length - b[0].length).slice(0, 20)) console.error(key)
console.log(`${n} programs, ${acc} accepted, from seed ${process.argv[3] ?? 1}: ${found.size === 0 ? "nothing wrong" : `${found.size} wrong`}`)
process.exitCode = found.size === 0 && acc > 0 ? 0 : 1
