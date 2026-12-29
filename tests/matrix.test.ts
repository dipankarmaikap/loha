/**
 * Every kind of type goes through every operation. Loha must never make Rust
 * code that does not compile, so this only asks for programs that build and run.
 */
import { expect, test } from "bun:test"
import { execute } from "./helpers"

const declarations = `
    type Color = "red" | "blue";
    type Plain = { id: int; name: string };
    type Node = { value: int; next: Node | null };
    type Tree = { name: string; children: Tree[] };
    type Shape = { kind: "circle"; radius: float } | { kind: "box"; at: Plain };
    type Expr = { kind: "num"; value: int } | { kind: "add"; left: Expr; right: Expr } | { kind: "list"; items: Expr[] };
    type Json = { kind: "null" } | { kind: "text"; text: string } | { kind: "array"; items: Json[] } | { kind: "object"; fields: Map<string, Json> };
    type Problem = { kind: "problem"; why: string };
    function twice(n: int): int { return n * 2; }
    function zero(): int { return 0; }
    function step(n: mut int): int { n += 1; return n - 1; }
`

/** A type, and code that makes a value of it. */
const values: Record<string, string> = {
    int: "7",
    uint8: "7",
    float32: "1.5",
    boolean: "true",
    string: '`t${twice(2)}`',
    Color: '"red"',
    Plain: '{ id: 1, name: "n" }',
    Node: "{ value: 1, next: { value: 2, next: null } }",
    Tree: '{ name: "root", children: [{ name: "leaf", children: [] }] }',
    Shape: '{ kind: "box", at: { id: 1, name: "n" } }',
    Expr: '{ kind: "add", left: { kind: "num", value: 1 }, right: { kind: "list", items: [{ kind: "num", value: 2 }] } }',
    Json: '{ kind: "array", items: [{ kind: "null" }, { kind: "text", text: "a" }] }',
    "int[]": "[1, 2]",
    "string[]": '["a", "b"]',
    "Plain[]": '[{ id: 1, name: "n" }]',
    "Tree[]": '[{ name: "leaf", children: [] }]',
    "int[][]": "[[1], [2, 3]]",
    "(Plain | null)[]": '[null, { id: 1, name: "n" }]',
    "(string | null)[]": '[null, "a"]',
    "Map<string, int>": "new Map<string, int>()",
    "Map<int, Plain>": "new Map<int, Plain>()",
    "Map<Color, Json>": "new Map<Color, Json>()",
}
const all: [string, string][] = Object.entries(values).flatMap(([type, value]) => [
    [type, value],
    [`${type} | null`, value],
    [`${type} | null`, "null"],
])

const wrap = (type: string) => (type.includes("|") ? `(${type})` : type)

function operations(type: string, value: string, i: number): string {
    const nullable = type.endsWith("| null")
    const inner = type.replace(/ \| null$/, "")
    const list = `${wrap(type)}[]`
    // These can be reused freely, so there is nothing to give away.
    const own = ["int", "uint8", "float32", "boolean", "string", "Color"].includes(inner) ? "" : "own "
    return `
    type Holder${i} = { item: ${type}; other: int };
    function make${i}(): ${type} { return ${value}; }
    function read${i}(v: ${type}): int { return 1; }
    function pass${i}(v: ${type}): int { return read${i}(v); }
    function change${i}(v: mut ${type}): void { v = make${i}(); v = v.clone(); }
    function changeMore${i}(v: mut ${type}): void { change${i}(mut v); change${i}(mut v); }
    function keep${i}(v: ${own}${type}): ${type} { return v; }
    function fail${i}(bad: boolean): ${type} throws Problem { if (bad) { throw { kind: "problem", why: "w" }; } return ${value}; }
    function again${i}(bad: boolean): ${type} throws Problem { const v = try fail${i}(bad); return v; }
    function call${i}(f: (v: ${type}) => int, v: ${type}): int { return f(v); }
    function pick${i}(list: ${list}, n: int): ${type} { for (const v of list) { if (n === read${i}(v)) { return v.clone(); } } return ${value}; }
    function use${i}(): void {
        const a: ${type} = ${value};
        let b: ${type} = make${i}();
        const seen = read${i}(a) + pass${i}(b) + read${i}(make${i}()) + call${i}(read${i}, a) + read${i}(${value});
        assert(seen === 5);
        change${i}(mut b); changeMore${i}(mut b);
        let c: ${type} = a.clone();
        c = b.clone();
        let holder: Holder${i} = { item: c.clone(), other: 1 };
        const look = holder.item;
        assert(read${i}(look) + read${i}(holder.item) === 2);
        change${i}(mut holder.item); holder.item = make${i}(); holder.item = keep${i}(holder.item.clone());
        const second = holder.clone();
        const kept: ${type} = ${own}second.item;
        let list: ${list} = [kept.clone(), ${value}];
        list.push(make${i}()); list.push(c.clone()); list.insert(0, keep${i}(b.clone()));
        list[0] = a.clone(); change${i}(mut list[1]); swap(mut list, 0, 1);
        const first = list[0]; assert(read${i}(first) === 1);
        const picked = pick${i}(list, 1); assert(read${i}(picked) === 1);
        const gone = list.remove(0); assert(read${i}(gone) === 1);
        const last = list.pop(); if (last !== null) { assert(read${i}(last) === 1); const mine = last.clone(); keep${i}(mine.clone()); }
        list.append(list.clone()); list.reverse();
        const part = list.slice(0, 2); assert(part.length === 2);
        let many: ${list} = filled(3, a.clone()); many.clear();
        ${nullable ? "" /* A \`Map\` cannot hold \`null\`, and \`T | null | null\` is the same as \`T | null\`. */ : `
        let map = new Map<string, ${type}>();
        map.set("a", make${i}()); map.set("b", a.clone());
        const found = map.get("a"); if (found !== null) { assert(read${i}(found) === 1); map.delete("b"); }
        const out = map.take("a"); assert(out !== null); assert(map.get("zz") === null);
        let maybe: ${type} | null = null; assert(maybe === null); maybe = make${i}();
        if (maybe !== null) { assert(read${i}(maybe) === 1); change${i}(mut maybe); keep${i}(maybe.clone()); }
        maybe = map.take("b"); const taken = take(mut maybe); if (taken !== null) { assert(read${i}(taken) === 1); }`}
        ${nullable ? `if (b !== null) { const sure: ${inner} = b.clone(); let next = sure.clone(); next = sure.clone(); } b = null; assert(b === null);` : ""}
        ${together(type, i, own)}
        const e = fail${i}(true) catch make${i}();
        const f = again${i}(false) catch (error) { print(error.why); return; };
        assert(read${i}(e) + read${i}(f) === 2);
        const g = again${i}(false) catch (error) { throwAway${i}(error); return; };
        let total = 0; for (const v of list) { total += read${i}(v); const w = v.clone(); total += read${i}(w); }
        for (const v of [make${i}(), a.clone()]) { total += read${i}(v); }
        assert(total > 4);
    }
    function throwAway${i}(p: Problem): void { print(p.why); }
    function touch${i}(v: mut ${type}): boolean { v = make${i}(); return true; }
    function swapBack${i}(v: mut ${type}): ${type} { const old = v.clone(); v = make${i}(); return old; }
    function beside${i}(h: mut Holder${i}, v: ${type}, n: int): int { h.other += n; h.item = v.clone(); return read${i}(v); }
    function holders${i}(): Holder${i}[] { return [{ item: make${i}(), other: 0 }]; }`
}

/** The same operations, where one part of a statement changes what another part uses. */
function together(type: string, i: number, own: string): string {
    const inner = type.replace(/ \| null$/, "")
    const nullable = type !== inner
    const adds = ["int", "uint8", "float32"].includes(inner) ? "1" : inner === "string" ? '"z"' : null
    // Text is looked at, not copied, so comparing it with its own change is an error.
    const compares = own === "" && type !== "string"
    return `
        let h: Holder${i} = { item: make${i}(), other: 0 }; let at = 0;
        assert(beside${i}(mut h, make${i}(), step(mut at)) === 1); assert(beside${i}(mut h, [make${i}()][zero()], step(mut at)) === 1);
        assert(beside${i}(mut h, holders${i}()[zero()].item, step(mut at)) === 1); assert(beside${i}(mut h, list[step(mut at) - 3], at) === 1);
        assert(beside${i}(mut h, pick${i}(list, 1), 0) === 1); assert(h.other === 7);
        if (touch${i}(mut h.item) && read${i}(h.item) === 1 && touch${i}(mut h.item)) { at += read${i}(h.item); }
        if (!touch${i}(mut h.item) || read${i}(h.item) !== 1) { return; }
        const gift: ${type} = make${i}(); if (at > 99) { keep${i}(${own}gift); exit(1); } assert(read${i}(gift) === 1);
        const far = list[0]; list[1] = far.clone(); at = 0; list[step(mut at)] = swapBack${i}(mut h.item); list[at] = list[at - 1].clone(); assert(at === 1);
        let seen2 = list[0]; for (const v of list) { if (read${i}(v) === 1) { seen2 = v; break; } } assert(read${i}(seen2) === 1);
        for (const v of holders${i}()) { const w = v.item; if (read${i}(w) === 1) { at += 1; } }
        switch (at) { case 2: if (touch${i}(mut h.item)) { break; } h.item = make${i}(); break; default: h.item = make${i}(); } assert(read${i}(h.item) === 1);
        ${compares ? "let twin = h.item; assert(twin === swapBack" + i + "(mut twin)); assert((twin === swapBack" + i + "(mut twin)) === true);" : ""}
        ${adds === null ? "" : nullable ? `
        if (h.item !== null) { h.item += ${adds}; h.item += h.item; } let more: ${type} = ${adds}; if (more !== null) { more += ${adds}; more += more; }
        if (list[0] !== null) { at += 1; } const from = list[0]; if (from !== null) { more = from; more += from; }` : `
        h.item += ${adds}; h.item += h.item; list[at - step(mut at)] += list[0]; list[0] += ${adds}; const from = list[0]; h.item += from;`}`
}

// Several programs, so that they build next to each other.
const parts = 6
for (let part = 0; part < parts; part++) {
    test.concurrent(`every type through every operation, part ${part + 1}`, async () => {
        const mine = all.map((v, i) => [v, i] as const).filter(([, i]) => i % parts === part)
        const source = `${declarations}${mine.map(([[type, value], i]) => operations(type, value, i)).join("\n")}
            function main(): void { ${mine.map(([, i]) => `use${i}();`).join(" ")} print("done"); }`
        expect(await execute(`matrix-${part}`, source)).toEqual({ out: "done\n", err: "", code: 0 })
    }, 120_000)
}
