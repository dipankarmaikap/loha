/**
 * Makes random programs from typed pieces, together with the same program in
 * JavaScript, and compares what they print and how they end. The answer does
 * not come from Loha, so this also finds values and orders that are wrong in
 * every build.
 *
 *     bun tests/generate.ts [seconds] [seed]
 *
 * A program grows one statement at a time and keeps what the checker accepts,
 * so it uses the rules up to their edges. Every piece of code is a `Pair`:
 * `l` is the Loha text and `t` the JavaScript text. In JavaScript a variable
 * is an object `{ v }`, so that `mut` can be a reference, and whole numbers are
 * `bigint`. Same seed, same programs: to see one again, use its seed and 1 second.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { join } from "node:path"
import { buildRust } from "../src/cli/rustc"
import { analyze, compile } from "../src/compiler/compile"

const secs = Number(process.argv[2] ?? 60)
let seed = Number(process.argv[3] ?? 1)
const folder = join(import.meta.dir, "..", ".loha-build", "generate")
mkdirSync(folder, { recursive: true })

let s = seed
/** A random whole number below n. */
const r = (n: number) => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % n
}
const pick = <T>(a: readonly T[]): T => a[r(a.length)]!
type Pair = { l: string; t: string }
/** What every Loha program starts with. */
const LP = `type C = "r" | "g" | "b";
type Q = { k: int; u: uint8 };
type P = { n: int; s: string; l: int[]; o: Q | null; c: C };
type S = { kind: "a"; n: int; q: Q } | { kind: "b"; t: string; n: int } | { kind: "c"; l: int[] };
type X = { kind: "x"; n: int };
type Y = { kind: "y"; s: string };
function t(n: int): int { print(\`t\${n}\`); return n; }
function inc(n: mut int): int { n += 1; return n; }
function incb(n: mut uint8): uint8 { n = uint8((int(n) + 7) % 256); return n; }
function clr(x: mut int | null): boolean { x = null; return true; }
function setn(x: mut int | null, v: int): boolean { x = v; return v % 2 === 0; }
function clq(x: mut Q | null): boolean { x = null; return true; }
function flip(s: mut S): int { if (s.kind === "a") { s = { kind: "b", t: "f", n: s.n + 1 }; return 1; } s = { kind: "c", l: [7, 8] }; return 2; }
function chg(p: mut P): int { p.n += 1; p.l.push(p.n); p.o = null; p.c = "b"; return p.l.length; }
function eat(p: own P): int { return p.n + p.l.length; }
function eatl(l: own int[]): int { return l.length; }
function fail(n: int): int throws X { if (n % 3 === 0) { throw { kind: "x", n }; } return n; }
function fail2(n: int): string throws X | Y { if (n % 5 === 0) { throw { kind: "y", s: "five" }; } const m = try fail(n); return \`ok\${m}\`; }
function failp(n: int): P throws X { const m = try fail(n); return mkp(m); }
function mkq(n: int): Q { return { k: n, u: 3 }; }
function mkp(n: int): P { return { n, s: \`p\${n}\`, l: [n, 2, 3], o: { k: n, u: 200 }, c: "g" }; }
function mks(n: int): S { switch (n % 3) { case 0: return { kind: "a", n, q: mkq(n) }; case 1: return { kind: "b", t: "tt", n }; default: return { kind: "c", l: [n] }; } }
function mkl(n: int): int[] { return [n, n + 1, n + 2]; }
function mkn(n: int): int | null { if (n % 2 === 0) { return null; } return n; }
function mkqn(n: int): Q | null { if (n % 2 === 0) { return null; } return mkq(n); }
function rdp(p: P): int { return p.n + p.l.length + p.s.length; }
function rdq(q: Q): int { return q.k; }
function rds(s: S): int { switch (s.kind) { case "a": return s.n; case "b": return s.t.length; case "c": return s.l.length; } }
function rdn(x: int | null): int { if (x === null) { return -1; } return x; }
function rdqn(x: Q | null): int { if (x === null) { return -2; } return x.k + int(x.u); }
function rdl(l: int[]): int { let a = 0; for (const x of l) { a = a * 3 % 1000003 + x % 1000; } return a; }
function two(a: int, b: mut int, c: int): int { b += a * 2 % 100; return c - a % 100; }
function lq(l: Q[]): int { let a = 0; for (const x of l) { a += x.k % 1000; } return a; }
`
/** The same in JavaScript. `mode` 0 stops where a checked build does, and 1 wraps like a release build. */
const TP = `let mode=0; let out=[]; class Stop extends Error{} const print=(x)=>{ out.push(String(x)); if(out.length>20000) throw new Stop("long") };
const I=(v,b=64,g=true)=>{ const w=g?BigInt.asIntN(b,v):BigInt.asUintN(b,v); if(w!==v&&mode===0) throw new Stop("L0601"); return w }; const NF=(v,b,g)=>{ const w=g?BigInt.asIntN(b,v):BigInt.asUintN(b,v); if(w!==v&&mode===0) throw new Stop("L0604"); return w };
const dv=(a,b,n=64,g=true)=>{ if(b===0n) throw new Stop("L0602"); return I(a/b,n,g)}; const rm=(a,b)=>{ if(b===0n) throw new Stop("L0602"); return a%b};
const at=(l,i)=>{ if(i<0n||i>=BigInt(l.length)) throw new Stop("L0605"); return l[Number(i)] }; const st=(l,i,f)=>{ if(i<0n||i>=BigInt(l.length)) throw new Stop("L0605"); l[Number(i)]=f(l[Number(i)]) };
const By=(s,i)=>{ if(i<0n||i>=BigInt(s.length)) throw new Stop("L0605"); return BigInt(s.charCodeAt(Number(i))) }; const L=(x)=>BigInt(x.length); 
const sl=(x,a,b)=>{ for(const i of [a,b]) if(i<0n||i>BigInt(x.length)) throw new Stop("L0605"); return cl(x.slice(Number(a),Number(b))) }; const ix=(a,b)=>{const i=a.indexOf(b); return i<0?null:BigInt(i)};
const ins=(l,i,v)=>{ if(i<0n||i>BigInt(l.length)) throw new Stop("L0605"); l.splice(Number(i),0,v)}; const del=(l,i)=>{ at(l,i); return l.splice(Number(i),1)[0]}; const pop=(l)=>l.length?l.pop():null;
const mt=(m,k)=>{const v=m.get(k)??null; m.delete(k); return v}; const sh=(a,b,k)=>{ if(b<0n||b>=64n){ if(mode===0) throw new Stop("L0603"); b=BigInt.asUintN(6,b)} return k?a>>b:BigInt.asIntN(64,a<<b)};
class Th extends Error{ constructor(e){super();this.e=e} } const ca=(f,g)=>{ try{return f()}catch(x){ if(x instanceof Th) return g(x.e); throw x} };
const t=(n)=>{print("t"+n);return n}; const inc=(n)=>{n.v=I(n.v+1n);return n.v}; const incb=(n)=>{n.v=(n.v+7n)%256n; return n.v}; const clr=(x)=>{x.v=null;return true}; const setn=(x,v)=>{x.v=v;return v%2n===0n}; const clq=clr;
const flip=(s)=>{ if(s.v.kind==="a"){ s.v={kind:"b",t:"f",n:I(s.v.n+1n)}; return 1n} s.v={kind:"c",l:[7n,8n]}; return 2n}; const chg=(p)=>{p.v.n=I(p.v.n+1n);p.v.l.push(p.v.n);p.v.o=null;p.v.c="b";return L(p.v.l)}; const eat=(p)=>I(p.n+L(p.l)); const eatl=(l)=>L(l);
const fail=(n)=>{ if(n%3n===0n) throw new Th({kind:"x",n}); return n}; const fail2=(n)=>{ if(n%5n===0n) throw new Th({kind:"y",s:"five"}); return "ok"+fail(n)}; const failp=(n)=>mkp(fail(n));
const mkq=(n)=>({k:n,u:3n}); const mkp=(n)=>({n,s:"p"+n,l:[n,2n,3n],o:{k:n,u:200n},c:"g"}); const mks=(n)=>n%3n===0n?{kind:"a",n,q:mkq(n)}:n%3n===1n?{kind:"b",t:"tt",n}:{kind:"c",l:[n]}; const mkl=(n)=>[n,I(n+1n),I(n+2n)]; const mkn=(n)=>n%2n===0n?null:n; const mkqn=(n)=>n%2n===0n?null:mkq(n);
const rdp=(p)=>I(I(p.n+L(p.l))+L(p.s)); const rdq=(q)=>q.k; const rds=(s)=>s.kind==="a"?s.n:s.kind==="b"?L(s.t):L(s.l); const rdn=(x)=>x===null?-1n:x; const rdqn=(x)=>x===null?-2n:I(x.k+x.u); const rdl=(l)=>{let a=0n; for(const x of l) a=a*3n%1000003n+x%1000n; return a}; const two=(a,b,c)=>{b.v=I(b.v+I(a*2n)%100n);return I(c-a%100n)}; const lq=(l)=>{let a=0n; for(const x of l) a+=x.k%1000n; return a};
const cl=(x)=>structuredClone(x); const more=(l,m)=>{ if(l.length+m.length>1000000) throw new Stop("long"); for(const x of m) l.push(x) };
const rf=(g,s)=>({get v(){return g()},set v(x){s(x)}});
`
const types = [
    "int",
    "uint8",
    "float",
    "boolean",
    "string",
    "C",
    "P",
    "Q",
    "S",
    "int[]",
    "Q[]",
    "string[]",
    "int | null",
    "Q | null",
    "string | null",
    "Map<string, int>",
    "Map<int, Q>",
] as const
type T = (typeof types)[number]
interface V {
    n: string
    ty: T
    mut: boolean
}
let vars: V[] = []
let vn = 0
let loopDepth = 0
let inFn: "void" | "int" = "void"
let throwing = false
const free = (t: T) => ["int", "uint8", "float", "boolean", "string", "C", "int | null", "string | null"].includes(t)
const e = (l: string, t: string): Pair => ({ l, t })
/** places of a type: var, field, item */
function place(ty: T, forMut = false): (Pair & { ref: string }) | null {
    const c: (() => (Pair & { ref: string }) | null)[] = []
    const add = (l: string, t: string) => c.push(() => ({ l, t, ref: `rf(()=>${t},(z)=>{${t}=z})` }))
    for (const v of vars) {
        if (forMut && !v.mut) continue
        if (v.ty === ty) for (let i = 0; i < 3; i++) add(v.n, `${v.n}.v`)
        const f = (n: string, x: T) => {
            if (x === ty) add(`${v.n}.${n}`, `${v.n}.v.${n}`)
        }
        if (v.ty === "P") {
            f("n", "int")
            f("s", "string")
            f("l", "int[]")
            f("o", "Q | null")
            f("c", "C")
            if (r(3) === 0) {
                if (ty === "int") add(`${v.n}.o.k`, `${v.n}.v.o.k`)
                if (ty === "Q") add(`${v.n}.o`, `${v.n}.v.o`)
            }
        }
        if (v.ty === "Q" || v.ty === "Q | null") {
            f("k", "int")
            f("u", "uint8")
            if (ty === "Q" && v.ty !== "Q") add(v.n, `${v.n}.v`)
        }
        if (v.ty === "S") {
            f("n", "int")
            f("t", "string")
            f("l", "int[]")
            f("q", "Q")
        }
        if (v.ty === "int | null" && ty === "int") add(v.n, `${v.n}.v`)
        if (v.ty === "string | null" && ty === "string") add(v.n, `${v.n}.v`)
        if (!forMut && ((v.ty === "int[]" && ty === "int") || (v.ty === "Q[]" && ty === "Q") || (v.ty === "string[]" && ty === "string")))
            c.push(() => {
                const i = r(2) ? expr("int", 1) : pure()
                return { l: `${v.n}[${i.l}]`, t: `at(${v.n}.v,${i.t})`, ref: "" }
            })
        if (!forMut && v.ty === "Q[]" && ty === "int")
            c.push(() => {
                const i = r(3) ? pure() : expr("int", 1)
                return { l: `${v.n}[${i.l}].k`, t: `at(${v.n}.v,${i.t}).k`, ref: "" }
            })
    }
    return c.length === 0 ? null : pick(c)()
}
const lit = (): Pair => {
    const n = pick([0, 1, 2, 3, 4, 5, 7, 10, 63, 100, 255, 1000, 4294967296, 1])
    const m = r(5) === 0
    return m && n ? e(`-${n}`, `(-${n}n)`) : r(60) === 0 ? e("9223372036854775807", "9223372036854775807n") : e(`${n}`, `${n}n`)
}
function pure(): Pair {
    const ints = vars.filter((v) => v.ty === "int")
    if (ints.length && r(3) === 0) {
        const v = pick(ints)
        return e(v.n, `${v.n}.v`)
    }
    const n = r(3)
    return e(`${n}`, `${n}n`)
}
function cond(d: number): Pair {
    const nv = vars.filter((v) => v.ty.endsWith("| null") || v.ty === "P"),
        sv = vars.filter((v) => v.ty === "S")
    const k = r(12)
    if (k < 4 && nv.length) {
        const v = pick(nv)
        const x = v.ty === "P" ? e(`${v.n}.o`, `${v.n}.v.o`) : e(v.n, `${v.n}.v`)
        const op = pick(["===", "!==", "!=="])
        return e(`${x.l} ${op} null`, `(${x.t}${op}null)`)
    }
    if (k < 7 && sv.length) {
        const v = pick(sv)
        const op = pick(["===", "===", "!=="]),
            q = pick(["a", "b", "c"])
        return e(`${v.n}.kind ${op} "${q}"`, `(${v.n}.v.kind${op}"${q}")`)
    }
    if (k < 9 && d > 0) {
        const o = pick(["&&", "||", "&&"])
        const a = cond(d - 1),
            b = cond(d - 1)
        return e(`(${a.l} ${o} ${b.l})`, `(${a.t}${o}${b.t})`)
    }
    if (k >= 10) {
        const x = r(2)
            ? call("clr", mutArg("int | null"))
            : r(2)
              ? call("clq", mutArg("Q | null"))
              : (() => {
                    const f = call("flip", mutArg("S"))
                    return f && e(`(${f.l} > 0)`, `(${f.t}>0n)`)
                })()
        if (x) return x
    }
    if (k === 9 && d > 0) {
        const a = cond(d - 1)
        return e(`!(${a.l})`, `(!${a.t})`)
    }
    return expr("boolean", d)
}
function mutArg(ty: T): Pair | null {
    const p = place(ty, true)
    return p === null ? null : e(`mut ${p.l}`, p.ref)
}
function call(n: string, ...a: (Pair | null)[]): Pair | null {
    return a.includes(null) ? null : e(`${n}(${a.map((x) => x!.l).join(", ")})`, `${n}(${a.map((x) => x!.t).join(",")})`)
}
function look(ty: T, d: number): Pair {
    return (r(4) ? place(ty) : null) ?? expr(ty, d)
}
function expr(ty: T, d: number): Pair {
    for (let k = 0; k < 6; k++) {
        const x = tryExpr(ty, d)
        if (x !== null) return x
    }
    return base(ty)
}
function base(ty: T): Pair {
    switch (ty) {
        case "int":
            return lit()
        case "uint8": {
            const n = r(256)
            return e(`uint8(${n})`, `${n}n`)
        }
        case "float": {
            const n = r(40) / 2
            return e(`${n % 1 ? n : n + ".0"}`, `${n}`)
        }
        case "boolean":
            return pick([e("true", "true"), e("false", "false")])
        case "string": {
            const x = "abcdefghijklmnopqrstuvwxyz".slice(0, pick([0, 1, 2, 5, 11, 21, 22, 23]))
            return e(`"${x}"`, `"${x}"`)
        }
        case "C": {
            const x = pick(["r", "g", "b"])
            return e(`"${x}"`, `"${x}"`)
        }
        case "P":
            return call("mkp", lit())!
        case "Q":
            return call("mkq", lit())!
        case "S":
            return call("mks", lit())!
        case "int[]":
            return call("mkl", lit())!
        case "Q[]":
            return e(`[mkq(1), mkq(2)]`, `[mkq(1n),mkq(2n)]`)
        case "string[]":
            return e(`["x", "yy"]`, `["x","yy"]`)
        case "int | null":
            return call("mkn", lit())!
        case "Q | null":
            return call("mkqn", lit())!
        case "string | null":
            return pick([e("null", "null"), e(`"n"`, `"n"`)])
        case "Map<string, int>":
            return e("new Map<string, int>()", "new Map()")
        case "Map<int, Q>":
            return e("new Map<int, Q>()", "new Map()")
    }
}
function tryExpr(ty: T, d: number): Pair | null {
    if (r(3) === 0) {
        const p = place(ty)
        if (p) {
            if (free(ty)) return p
            if (r(3) === 0) return p
            return e(`${p.l}.clone()`, `cl(${p.t})`)
        }
    }
    if (d <= 0) return base(ty)
    const x = (t: T) => expr(t, d - 1),
        lk = (t: T) => look(t, d - 1)
    switch (ty) {
        case "int":
            switch (r(24)) {
                case 0:
                case 1: {
                    const a = x("int"),
                        b = x("int"),
                        o = pick(["+", "-", "*"])
                    return e(`(${a.l} ${o} ${b.l})`, `I(${a.t}${o}${b.t})`)
                }
                case 2: {
                    const a = x("int"),
                        b = x("int")
                    return r(2) ? e(`(${a.l} / ${b.l})`, `dv(${a.t},${b.t})`) : e(`(${a.l} % ${b.l})`, `rm(${a.t},${b.t})`)
                }
                case 3: {
                    const a = x("int"),
                        b = x("int"),
                        o = pick(["&", "|", "^"])
                    return e(`(${a.l} ${o} ${b.l})`, `(${a.t}${o}${b.t})`)
                }
                case 4: {
                    const a = x("int"),
                        b = r(4) ? e("3", "3n") : x("int"),
                        o = r(2)
                    return e(`(${a.l} ${o ? ">>" : "<<"} ${b.l})`, `sh(${a.t},${b.t},${o})`)
                }
                case 5:
                    return call("t", x("int"))
                case 6:
                case 7:
                    return call("inc", mutArg("int"))
                case 8:
                    return call("flip", mutArg("S"))
                case 9:
                    return call("chg", mutArg("P"))
                case 10:
                    return r(2) ? call("rdp", lk("P")) : call("rds", lk("S"))
                case 11:
                    return r(2) ? call("rdn", lk("int | null")) : call("rdqn", lk("Q | null"))
                case 12:
                    return r(2) ? call("rdl", lk("int[]")) : call("rdq", lk("Q"))
                case 13: {
                    const l = pick(["int[]", "string", "Q[]"] as const)
                    const a = lk(l)
                    return e(`${a.l}.length`, `L(${a.t})`)
                }
                case 14: {
                    const a = x("int"),
                        b = x("int")
                    return e(`(fail(${a.l}) catch ${b.l})`, `((z)=>ca(()=>fail(z),()=>${b.t}))(${a.t})`)
                }
                case 15: {
                    const a = lk("string"),
                        i = pure()
                    return e(`int(${a.l}[${i.l}])`, `By(${a.t},${i.t})`)
                }
                case 16: {
                    const a = x("int"),
                        m = mutArg("int"),
                        b = x("int")
                    return call("two", a, m, b)
                }
                case 17: {
                    const p = place("P")
                    return p && e(`eat(own ${p.l})`, `eat(${p.t})`)
                }
                case 18: {
                    const a = x("uint8")
                    return e(`int(${a.l})`, a.t)
                }
                case 19: {
                    const a = x("int"),
                        b = x("int"),
                        o = pick(["min", "max"])
                    return e(`Math.${o}(${a.l}, ${b.l})`, `((a,b)=>a${o === "min" ? "<" : ">"}b?a:b)(${a.t},${b.t})`)
                }
                case 20: {
                    const a = x("int")
                    return e(`(-${a.l})`, `I(-${a.t.startsWith("-") ? `(${a.t})` : a.t})`)
                }
                case 21: {
                    const p = mutArg("int[]")
                    if (!p) return null
                    const i = pure()
                    return e(`${p.l.slice(4)}.remove(${i.l})`, `del(${p.t}.v,${i.t})`)
                }
                case 22:
                    return throwing
                        ? (() => {
                              const a = x("int")
                              return e(`(try fail(${a.l}))`, `fail(${a.t})`)
                          })()
                        : null
                default: {
                    const m = place("Map<string, int>")
                    return m && e(`${m.l}.size`, `BigInt(${m.t}.size)`)
                }
            }
        case "uint8":
            switch (r(4)) {
                case 0:
                    return call("incb", mutArg("uint8"))
                case 1: {
                    const a = x("uint8"),
                        b = x("uint8"),
                        o = pick(["+", "-", "*"])
                    return e(`(${a.l} ${o} ${b.l})`, `I(${a.t}${o}${b.t},8,false)`)
                }
                case 2: {
                    const a = x("int")
                    return e(`uint8(${a.l} & 255)`, `NF(${a.t}&255n,8,false)`)
                }
                default: {
                    const a = x("uint8"),
                        b = x("uint8")
                    return e(`(${a.l} / ${b.l})`, `dv(${a.t},${b.t},8,false)`)
                }
            }
        case "float": {
            const a = x("float"),
                b = x("float"),
                o = pick(["+", "-", "*"])
            return r(5)
                ? e(`(${a.l} ${o} ${b.l})`, `(${a.t}${o}${b.t})`)
                : e(
                        `float(${r(5) + 1})`.replace(/\d/, (m) => m),
                        "",
                    ).t === ""
                  ? null
                  : null
        }
        case "boolean":
            switch (r(9)) {
                case 0:
                case 1: {
                    const k = pick(["int", "uint8", "string", "float"] as const)
                    const a = x(k),
                        b = x(k),
                        o = pick(["<", ">", "<=", ">=", "===", "!=="])
                    return e(`(${a.l} ${o} ${b.l})`, `(${a.t}${o}${b.t})`)
                }
                case 2: {
                    const a = x("C"),
                        b = x("C")
                    if (/^"/.test(a.l)) return null
                    return e(`(${a.l} ${pick(["==="])} ${b.l})`, `(${a.t}===${b.t})`)
                }
                case 3:
                    return r(2) ? call("clr", mutArg("int | null")) : call("clq", mutArg("Q | null"))
                case 4:
                    return call("setn", mutArg("int | null"), x("int"))
                case 5:
                    return cond(d - 1)
                case 6: {
                    const a = lk("int[]"),
                        b = x("int")
                    return e(`${a.l}.includes(${b.l})`, `${a.t}.includes(${b.t})`)
                }
                case 7: {
                    const m = place("Map<string, int>"),
                        k = x("string")
                    return m && e(`${m.l}.has(${k.l})`, `${m.t}.has(${k.t})`)
                }
                default: {
                    const a = x("int | null"),
                        b = x("int | null")
                    return /^null/.test(a.l + b.l) || b.l === "null" ? null : e(`(${a.l} === ${b.l})`, `(${a.t}===${b.t})`)
                }
            }
        case "string":
            switch (r(7)) {
                case 0:
                case 1: {
                    const a = x("string"),
                        b = x("string")
                    return e(`(${a.l} + ${b.l})`, `(${a.t}+${b.t})`)
                }
                case 2:
                case 3: {
                    const a = x(pick(["int", "boolean", "C", "uint8", "string"] as const)),
                        b = x("int")
                    return e("`<${" + a.l + "}{}${" + b.l + "}>`", "`<${" + a.t + "}{}${" + b.t + "}>`")
                }
                case 4: {
                    const a = lk("string"),
                        i = r(3)
                    return e(`${a.l}.slice(${i})`, `sl(${a.t},${i}n,L(${a.t}))`).l.includes("(") && /[a-z]+\(/.test(a.l)
                        ? null
                        : e(`${a.l}.slice(${i})`, `sl(${a.t},${i}n,L(${a.t}))`)
                }
                case 5: {
                    const a = x("int")
                    return e(`(fail2(${a.l}) catch "bad")`, `((z)=>ca(()=>fail2(z),()=>"bad"))(${a.t})`)
                }
                default: {
                    const a = lk("string")
                    return e(`${a.l}.toUpperCase()`, `${a.t}.toUpperCase()`)
                }
            }
        case "P": {
            if (r(2)) {
                const a = x("int"),
                    b = x("string"),
                    c = x("int[]"),
                    g = x("Q | null"),
                    h = x("C")
                return e(`{ n: ${a.l}, s: ${b.l}, l: ${c.l}, o: ${g.l}, c: ${h.l} }`, `({n:${a.t},s:${b.t},l:${c.t},o:${g.t},c:${h.t}})`).l.length > 300
                    ? null
                    : null
            }
            return call("mkp", x("int"))
        }
        case "Q":
            return call("mkq", x("int"))
        case "S":
            return call("mks", x("int"))
        case "int[]":
            switch (r(5)) {
                case 0: {
                    const a = x("int"),
                        b = x("int"),
                        c = x("int")
                    return e(`[${a.l}, ${b.l}, ${c.l}]`, `[${a.t},${b.t},${c.t}]`)
                }
                case 1: {
                    const a = place("int[]")
                    return a && e(`${a.l}.slice(1, 2)`, `sl(${a.t},1n,2n)`)
                }
                case 2: {
                    const p = place("P")
                    return p && e(`own ${p.l}.l`, `${p.t}.l`)
                }
                default:
                    return call("mkl", x("int"))
            }
        case "Q[]": {
            const a = x("Q"),
                b = x("Q")
            return e(`[${a.l}, ${b.l}]`, `[${a.t},${b.t}]`)
        }
        case "int | null":
            switch (r(5)) {
                case 0:
                    return x("int")
                case 1: {
                    const p = mutArg("int | null")
                    return p && e(`take(${p.l})`, `((q)=>{const z=q.v;q.v=null;return z})(${p.t})`)
                }
                case 2: {
                    const m = place("Map<string, int>"),
                        k = x("string")
                    return m && e(`${m.l}.get(${k.l})`, `(${m.t}.get(${k.t})??null)`)
                }
                case 3: {
                    const p = mutArg("int[]")
                    return p && e(`${p.l.slice(4)}.pop()`, `pop(${p.t}.v)`)
                }
                default:
                    return call("mkn", x("int"))
            }
        case "Q | null":
            switch (r(5)) {
                case 0:
                    return x("Q")
                case 1: {
                    const p = mutArg("Q | null")
                    return p && e(`take(${p.l})`, `((q)=>{const z=q.v;q.v=null;return z})(${p.t})`)
                }
                case 2: {
                    const p = mutArg("Q[]")
                    return p && e(`${p.l.slice(4)}.pop()`, `pop(${p.t}.v)`)
                }
                case 3: {
                    const m = mutArg("Map<int, Q>"),
                        k = x("int")
                    return m && e(`${m.l.slice(4)}.take(${k.l})`, `mt(${m.t}.v,${k.t})`)
                }
                default:
                    return call("mkqn", x("int"))
            }
        default:
            return null
    }
}
// Growing a program
let L = "",
    TT = "",
    close: string[] = [],
    accepted = 0
/** Whether the program is still valid with this added to it. */
const ok = (l: string) => analyze("m.loha", (f) => (f === "m.loha" ? L + l + close.toReversed().join("") + "\nfunction main(): void {}" : null)).ir !== null
const push = (x: Pair) => {
    L += x.l
    TT += x.t
}
function simple(): void {
    for (let k = 0; k < 12; k++) {
        let x: Pair | null = null
        const d = 1 + r(3)
        const save = vars.slice()
        let nv: V | null = null
        switch (r(16)) {
            case 0:
            case 1:
            case 2:
            case 3: {
                const ty = pick(types),
                    v = expr(ty, d),
                    n = `v${vn++}`
                const m = r(4) > 0
                nv = { n, ty, mut: m }
                x = e(
                    `${m ? "let" : "const"} ${n}${r(3) || !free(ty) || ty.includes("|") || /^"|^\[|^{/.test(v.l) || ty === "float" || ty === "C" ? `: ${ty}` : ""} = ${v.l};`,
                    `let ${n}={v:${v.t}};`,
                )
                break
            }
            case 4:
            case 5:
            case 6: {
                const ty = pick(types),
                    p = place(ty, true)
                if (!p) break
                const v = expr(ty, d)
                x = e(`${p.l} = ${v.l};`, `{const z=${v.t};${p.t}=z;}`)
                break
            }
            case 7:
            case 8: {
                const ty = pick(["int", "string", "uint8"] as const),
                    p = place(ty, true)
                if (!p) break
                const v = expr(ty, d)
                const o = ty === "string" ? "+" : pick(["+", "-", "*"])
                x = e(
                    `${p.l} ${o}= ${v.l};`,
                    ty === "string" ? `{const z=${v.t};${p.t}=${p.t}+z;}` : `{const z=${v.t};${p.t}=I(${p.t}${o}z${ty === "uint8" ? ",8,false" : ""});}`,
                )
                break
            }
            case 9: {
                const l = pick(["int[]", "Q[]", "string[]"] as const),
                    p = place(l, true)
                if (!p) break
                const it = l.slice(0, -2) as T
                const v = expr(it, d)
                const i = r(2) ? pure() : expr("int", 1)
                x = pick([
                    () => e(`${p.l}.push(${v.l});`, `{const z=${v.t};${p.t}.push(z);}`),
                    () => e(`${p.l}[${i.l}] = ${v.l};`, `{const i=${i.t};const z=${v.t};st(${p.t},i,()=>z);}`),
                    () => e(`${p.l}.insert(${i.l}, ${v.l});`, `{const i=${i.t};const z=${v.t};ins(${p.t},i,z);}`),
                    () => e(`${p.l}.reverse();`, `${p.t}.reverse();`),
                    () => e(`${p.l}.append(${p.l}.clone());`, `more(${p.t},cl(${p.t}));`),
                    () => {
                        const g = expr(l, 1)
                        return e(`${p.l}.append(${g.l});`, `{const z=${g.t};more(${p.t},z);}`)
                    },
                ])()
                break
            }
            case 10: {
                const p = place("Map<string, int>", true)
                if (!p) break
                const a = expr("string", 1),
                    v = expr("int", d)
                x = e(`${p.l}.set(${a.l}, ${v.l});`, `{const k=${a.t};${p.t}.set(k,${v.t});}`)
                break
            }
            case 11: {
                const p = place("Map<int, Q>", true)
                if (!p) break
                const a = expr("int", 1),
                    v = expr("Q", d)
                x = e(`${p.l}.set(${a.l}, ${v.l});`, `{const k=${a.t};${p.t}.set(k,${v.t});}`)
                break
            }
            case 12:
            case 13: {
                const v = expr(pick(["int", "boolean", "string", "uint8", "C", "float"] as const), d)
                x = e(`print(${v.l});`, `print(${v.t});`)
                break
            }
            case 14: {
                const a = expr("int", d)
                const n = `v${vn++}`
                const h = r(2) && loopDepth ? pick(["break", "continue"]) : inFn === "int" ? "return -9" : "return"
                const p = r(3)
                if (p === 0) {
                    x = e(
                        `fail(${a.l}) catch (er) { print(er.n); };`,
                        `{const zz=${a.t};try{fail(zz);}catch(q){if(!(q instanceof Th))throw q;const er=q.e;print(er.n);}}`,
                    )
                    break
                }
                nv = { n, ty: p === 1 ? "P" : "int", mut: true }
                const f = p === 1 ? "failp" : "fail"
                x = e(
                    `let ${n} = ${f}(${a.l}) catch (er) { print(er.n); ${h}; };`,
                    `let ${n}={v:null};const z${n}=${a.t};try{${n}.v=${f}(z${n});}catch(q){if(!(q instanceof Th))throw q;const er=q.e;print(er.n);${h.replace("-9", "-9n")};}`,
                )
                break
            }
            case 15: {
                const c = cond(1)
                x = e(`assert(${c.l} || true);`, `(${c.t}||true);`)
                if (r(3) === 0) x = e(`print(${c.l});`, `print(${c.t});`)
                break
            }
        }
        vars = save
        if (x === null || x.l.length > 400) continue
        x = e(`  ${x.l}\n`, x.t + "\n")
        if (ok(x.l)) {
            push(x)
            accepted++
            if (nv) vars.push(nv)
            return
        }
    }
}
function scoped(f: () => void) {
    const v = vars.slice()
    f()
    vars = v
}
function open(l: string, t: string, c: string, tc: string, inner: () => void): boolean {
    close.push(c)
    if (!ok(l)) {
        close.pop()
        return false
    }
    push(e(l, t))
    scoped(inner)
    close.pop()
    push(e(c, tc))
    return true
}
function stmts(n: number, d: number) {
    for (let i = 0; i < n; i++) stmt(d)
}
function jump() {
    if (r(4) !== 0) return
    const o = [inFn === "int" ? "return 77;" : "return;"]
    if (loopDepth) o.push("break;", "continue;", "break;")
    if (throwing) o.push(`throw { kind: "x", n: 5 };`)
    const j = pick(o)
    push(e(j, j.replace("77", "77n").replace(/throw (.*)5 };/, "throw new Th($15n});")))
}
function stmt(d: number) {
    if (d <= 0 || r(3)) return simple()
    switch (r(6)) {
        case 0:
        case 1: {
            for (let k = 0; k < 5; k++) {
                const c = cond(2)
                if (
                    open(`  if (${c.l}) {\n`, `if(${c.t}){`, "}\n", "}\n", () => {
                        stmts(1 + r(3), d - 1)
                        jump()
                    })
                ) {
                    if (r(2)) {
                        L = L.slice(0, -2)
                        TT = TT.slice(0, -2)
                        close.push("}\n")
                        push(e("} else {\n", "}else{"))
                        scoped(() => {
                            stmts(1 + r(2), d - 1)
                            jump()
                        })
                        close.pop()
                        push(e("}\n", "}\n"))
                    }
                    return
                }
            }
            return
        }
        case 2: {
            const n = `w${vn++}`
            const c = r(2) ? cond(1) : e("true", "true")
            push(e(`  let ${n} = 0;\n`, `let ${n}={v:0n};`))
            const lim = 1 + r(5)
            loopDepth++
            open(`  while (${n} < ${lim} && ${c.l}) { ${n} += 1;\n`, `while(${n}.v<${lim}n&&${c.t}){${n}.v+=1n;`, "}\n", "}\n", () => {
                stmts(1 + r(3), d - 1)
                jump()
            })
            loopDepth--
            return
        }
        case 3: {
            const n = `v${vn++}`
            const b = r(2) ? e(`${r(5)}`, "") : pure()
            if (b.t === "") b.t = b.l + "n"
            loopDepth++
            open(
                `  for (const ${n} of range(0, ${b.l} & 7)) {\n`,
                `for(let i_${n}=0n,e_${n}=${b.t}&7n;i_${n}<e_${n};i_${n}++){const ${n}={v:i_${n}};`,
                "}\n",
                "}\n",
                () => {
                    vars.push({ n, ty: "int", mut: false })
                    stmts(1 + r(3), d - 1)
                    jump()
                },
            )
            loopDepth--
            return
        }
        case 4: {
            const l = pick(["int[]", "Q[]", "string[]"] as const)
            const p = look(l, 1)
            const n = `v${vn++}`
            loopDepth++
            open(`  for (const ${n} of ${p.l}) {\n`, `for(const i_${n} of ${p.t}){const ${n}={v:i_${n}};`, "}\n", "}\n", () => {
                vars.push({ n, ty: l.slice(0, -2) as T, mut: false })
                stmts(1 + r(3), d - 1)
                jump()
            })
            loopDepth--
            return
        }
        default: {
            const k = r(4)
            const sv = vars.filter((v) => v.ty === "S"),
                cv = place("C")
            let h: Pair, cs: Pair[]
            if (k < 2 && sv.length) {
                const v = pick(sv)
                h = e(`${v.n}.kind`, `${v.n}.v.kind`)
                cs = ["a", "b", "c"].map((q) => e(`"${q}"`, `"${q}"`))
            } else if (k === 2 && cv) {
                h = cv
                cs = ["r", "g", "b"].map((q) => e(`"${q}"`, `"${q}"`))
            } else {
                h = expr("int", 1)
                cs = [0, 1, 2, 5].map((q) => e(`${q}`, `${q}n`))
            }
            const n = r(cs.length)
            const saved = [L, TT]
            close.push("  default: }\n")
            if (!ok(`  switch (${h.l}) {\n`)) {
                close.pop()
                return
            }
            push(e(`  switch (${h.l}) {\n`, `switch(${h.t}){`))
            loopDepth += 0
            const ld = loopDepth
            for (let i = 0; i <= n && i < cs.length; i++) {
                const c = cs[i]!
                if (!ok(`  case ${c.l}: break;\n`)) continue
                push(e(`  case ${c.l}:\n`, `case ${c.t}:{`))
                close.push("  break;\n")
                scoped(() => {
                    stmts(1 + r(2), d - 1)
                    if (r(2)) {
                        const q = cond(1)
                        const lbl = "  if (" + q.l + ") {\n"
                        if (open(lbl, `if(${q.t}){`, "break;}\n", "break;}\n", () => stmts(1, 0))) simple()
                    }
                })
                close.pop()
                push(e("  break;\n", "break;}\n"))
            }
            close.pop()
            push(e("  default:\n", "default:{"))
            close.push("}\n")
            scoped(() => {
                if (r(2)) stmts(1, d - 1)
            })
            close.pop()
            push(e("}\n", "}}\n"))
            return
        }
    }
}
function dump() {
    for (const v of vars) {
        const p = (
            {
                int: "print(@);",
                string: "print(@);",
                boolean: "print(@);",
                uint8: "print(@);",
                C: "print(@);",
                float: "print(@);",
                P: "print(rdp(@));",
                S: "print(rds(@));",
                Q: "print(rdq(@));",
                "int[]": "print(rdl(@));",
                "Q[]": "print(lq(@));",
                "string[]": "for (const z of @) { print(z); }",
                "int | null": "print(rdn(@));",
                "Q | null": "print(rdqn(@));",
                "string | null": "print(@ === null);",
                "Map<string, int>": "for (const z of @.keys()) { print(z); }",
                "Map<int, Q>": "for (const z of @.keys()) { print(z); }",
            } as Record<T, string>
        )[v.ty]
        const l = `  ${p.replace("@", v.n)}\n`
        if (ok(l)) push(e(l, p.replace("@", `${v.n}.v`).replace("const z of", "const z of").replace("=== null", "===null") + "\n"))
    }
}
const F = 4
function program(): { l: string; t: string } {
    // The functions do not call each other, so each one is checked without the others.
    let functions = ""
    TT = TP
    for (let f = 0; f < F; f++) {
        L = LP
        vars = []
        vn = 0
        loopDepth = 0
        inFn = r(2) ? "int" : "void"
        throwing = inFn === "int" && r(2) === 0
        const end = inFn === "int" ? "  return 0;\n}\n" : "}\n"
        close = [end]
        push(
            e(
                `function z${f}(a: int, p: mut P, n: int | null, q: Q | null, s: S, c: C): ${inFn}${throwing ? " throws X" : ""} {\n`,
                `const z${f}=(a_,p,n_,q_,s_,c_)=>{ const a={v:a_},n={v:n_},q={v:q_},s={v:s_},c={v:c_};\n`,
            ),
        )
        vars = [
            { n: "a", ty: "int", mut: false },
            { n: "p", ty: "P", mut: true },
            { n: "n", ty: "int | null", mut: false },
            { n: "q", ty: "Q | null", mut: false },
            { n: "s", ty: "S", mut: false },
            { n: "c", ty: "C", mut: false },
        ]
        stmts(8, 3)
        dump()
        push(e(end, inFn === "int" ? "return 0n;};\n" : "};\n"))
        kinds[f] = [inFn, throwing]
        functions += L.slice(LP.length)
    }
    let ml = "function main(): void {\n",
        mt = ""
    for (let i = 0; i < 3; i++)
        for (let f = 0; f < F; f++) {
            const [a, b, c, d, g] = [r(7), r(5), r(4), r(6), pick(["r", "g", "b"])]
            const args = `${a}, mut p, mkn(${b}), mkqn(${c}), mks(${d}), "${g}"`,
                ta = `${a}n,p,mkn(${b}n),mkqn(${c}n),mks(${d}n),"${g}"`
            const [k, th] = kinds[f]!
            ml += `  print("== ${f}"); { let p = mkp(${a}); ${k === "int" ? `print(z${f}(${args})${th ? " catch -5" : ""});` : `z${f}(${args});`} print(rdp(p)); }\n`
            mt += `print("== ${f}"); { let p={v:mkp(${a}n)}; ${k === "int" ? `print(${th ? `ca(()=>z${f}(${ta}),()=>-5n)` : `z${f}(${ta})`});` : `z${f}(${ta});`} print(rdp(p.v)); }\n`
        }
    return {
        l: LP + functions + ml + "}\n",
        t: TT + `return (m)=>{mode=m;out=[];let err="";try{${mt}}catch(x){if(!(x instanceof Stop||(x instanceof RangeError&&/memory|length/i.test(x.message))))throw x;err=x instanceof Stop?x.message:"long"}return {out:out.join("\\n"),err}}`,
    }
}
const kinds: [string, boolean][] = []
const end = Date.now() + secs * 1000
const seen = new Map<string, number>()
let tried = 0

/** Runs one program in both builds and in JavaScript. Returns what is wrong, or null. */
async function problem(source: string, js: string, name: string): Promise<[string, string] | null> {
    const run = new Function(js)() as (mode: number) => { out: string; err: string }
    // Programs that go on for too long, or double a text again and again, say nothing.
    const answers = [run(0), run(1)] as const
    for (const checked of [true, false]) {
        const wanted = answers[checked ? 0 : 1]
        if (wanted.err === "long") return null
        const { rust, diagnostics } = compile("m.loha", (f) => (f === "m.loha" ? source : null), { checked })
        if (rust === null) return [`refused only as a whole: ${diagnostics[0]!.code}`, `line ${diagnostics[0]!.span.line}`]
        const built = await buildRust(rust, `${name}-${checked}`, "run", folder)
        if (!built.ok) return ["rustc", built.error]
        const p = Bun.spawnSync([built.program], { stdout: "pipe", stderr: "pipe", timeout: 10_000 })
        rmSync(built.program, { force: true })
        const [out, err] = [p.stdout, p.stderr].map((b) => b.toString().replaceAll("\r\n", "\n").trimEnd()) as [string, string]
        if (/panicked/.test(err)) return ["a Rust message", err.slice(0, 300)]
        if (p.exitCode === null) return null
        const code = /error (L\d+)/.exec(err)?.[1] ?? ""
        if (out === wanted.out.trimEnd() && code === wanted.err) continue
        const [a, b] = [out.split("\n"), wanted.out.split("\n")]
        const at = Math.max(
            0,
            a.findIndex((line, i) => line !== b[i]),
        )
        return [
            "another result",
            `checked ${checked}, line ${at + 1}: ${JSON.stringify(a.slice(at, at + 3))} ${code}, but JavaScript has ${JSON.stringify(b.slice(at, at + 3))} ${wanted.err}`,
        ]
    }
    return null
}

async function work(id: number): Promise<void> {
    while (Date.now() < end) {
        const mine = ++seed
        s = mine * 7919
        const { l, t } = program()
        tried++
        let wrong: [string, string] | null
        try {
            wrong = await problem(l, t, `p${id}`)
        } catch (e) {
            wrong = ["crash", (e as Error).stack ?? ""]
        }
        if (wrong === null) continue
        const count = (seen.get(wrong[0]) ?? 0) + 1
        seen.set(wrong[0], count)
        if (count > 3) continue
        const file = join(folder, `wrong-${mine}`)
        writeFileSync(`${file}.loha`, l)
        writeFileSync(`${file}.js`, t)
        console.error(`${wrong[0]} (seed ${mine}, see ${file}.loha)\n  ${wrong[1]}`)
    }
}
/** Growing programs keeps one core busy, so several copies of this file work next to each other. */
const copies = process.argv[4] === "alone" ? 1 : Math.max(1, Math.min(6, availableParallelism() >> 1))
if (copies === 1) {
    await work(seed)
    console.log(`${tried} programs with ${accepted} statements, from seed ${process.argv[3] ?? 1}: ${seen.size === 0 ? "nothing wrong" : [...seen].map(([k, c]) => `${c} x ${k}`).join(", ")}`)
    process.exitCode = seen.size === 0 && tried > 0 ? 0 : 1
} else {
    const all = Array.from({ length: copies }, (_, i) =>
        Bun.spawn([process.execPath, import.meta.path, String(secs), String(seed + i * 100_000), "alone"], { stdout: "inherit", stderr: "inherit" }),
    )
    const codes = await Promise.all(all.map((p) => p.exited))
    process.exitCode = codes.every((c) => c === 0) ? 0 : 1
}
