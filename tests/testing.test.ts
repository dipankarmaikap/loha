/** `loha test`: examples, and promises tried with generated inputs. */
import { expect, test } from "bun:test"
import { codes, execute, main } from "./helpers"

const slow = 60_000
const start = "function main(): void { }"

test.concurrent("examples and promises", async () => {
    const r = await execute("promises", `
        type Item = { price: int; tags: string[] };
        type Tree = { value: int; left: Tree | null; right: Tree | null };
        type Shape = { kind: "dot" } | { kind: "box"; side: int };
        function pageCount(rows: int): int requires rows >= 0 && rows <= 1000000000 ensures result * 25 >= rows { return (rows + 24) / 25; }
        function wrong(rows: int): int requires rows >= 0 && rows <= 1000 ensures result * 25 >= rows { return rows / 25 + 1 - rows / 700; }
        function add(a: int, b: int): int ensures result >= a || b < 0 { return a + b; }
        function price(item: Item): int requires item.price > 0 ensures result > 0 { if (item.tags.length > 2) { return 0; } return item.price; }
        function sum(tree: Tree | null): float ensures result === result { if (tree === null) { return 0.0; } return float(tree.value) + sum(tree.left) + sum(tree.right); }
        function fill(list: mut int[], shape: Shape): void requires list.length < 5 ensures list.length > 0 { list.push(1); }
        function keep(list: own string[]): string[] ensures result.length > 1 { return list; }
        function never(n: int): int requires n > 1 && n < 1 { return n; }
        function reads(path: string): boolean ensures result || !result { return isFile(path); }
        function call(f: (n: int) => int): int ensures result > 0 { return 1; }
        function fails(n: int): int throws ParseError requires n > 0 ensures result > 5 { if (n < 6) { return try parseInt("x"); } return n; }
        test "adds" { assert(add(1, 2) === 3); }
        test "stops" { let list = [1]; print(list[int(1.5)]); }
        test "is false" { const n = 3; assert(n === 4); }
        ${start}`, "test")
    expect(r.err).toBe("")
    expect(r.out.replace(/add\(.*\)/, "ADD")).toBe(`ok      adds
failed  stops
        error L0605: position 1 is outside the list, which has 1 items
        main.loha:17:46
failed  is false
        error L0609: this is not true: n === 4
        main.loha:18:40
ok      pageCount keeps its promise (1000 generated inputs)
failed  wrong keeps its promise
        error L0608: \`wrong\` ensures result * 25 >= rows
        main.loha:6:18
        smallest example: wrong(701)
failed  add keeps its promise
        error L0601: this whole number is too big for its type
        main.loha:7:81
        smallest example: ADD
failed  price keeps its promise
        error L0608: \`price\` ensures result > 0
        main.loha:8:18
        smallest example: price({ price: 1, tags: ["", "", ""] })
ok      sum keeps its promise (1000 generated inputs)
ok      fill keeps its promise (1000 generated inputs)
failed  keep keeps its promise
        error L0608: \`keep\` ensures result.length > 1
        main.loha:11:18
        smallest example: keep([])
skipped never keeps its promise: no generated values were accepted by its requires
skipped reads keeps its promise: it uses isFile, which reaches outside the program
skipped call keeps its promise: values of type (a: int) => int cannot be generated
ok      fails keeps its promise (1000 generated inputs)

5 passed, 6 failed
`)
    expect(r.code).toBe(1)
}, slow)

test.concurrent("a broken promise stops the program, except in a plain release build", async () => {
    const source = `
        function half(n: int): int requires n >= 0 ensures result * 2 === n { return n / 2; }
        ${main("print(half(4)); const n = -2; print(half(n + programArguments().length));")}`
    const broken = source.replace("n + ", "3 + n - n + ")
    expect((await execute("broken-1", source)).err).toStartWith("error L0607: `half` requires n >= 0\n")
    expect((await execute("broken-2", broken)).err).toStartWith("error L0608: `half` ensures result * 2 === n\n")
    expect(await execute("broken-2", broken, "release")).toEqual({ out: "2\n1\n", err: "", code: 0 })
}, slow)

test("mistakes in promises", () => {
    expect(codes(`function f(a: mut int[]): void requires a.pop() === null { } ${start}`)).toEqual(["L0403"])
    expect(codes(`function f(a: own int[]): void ensures a.length > 0 { } ${start}`)).toEqual(["L0403"])
    expect(codes(`function f(a: int): void requires a { } ${start}`)).toEqual(["L0405"])
    expect(codes(`function f(a: int): void requires result > 0 { } ${start}`)).toEqual(["L0401"])
})
