# Loha specification, version 1

Loha reads like TypeScript and compiles to a fast native program. It has no garbage collector.

This file says what version 1 is. `ROADMAP.md` says which parts work today, and `docs/decisions/` says why the rules are the way they are. When a rule changes, it changes here first.

**What guides every choice:** the syntax should feel familiar to someone who writes TypeScript, but Loha does not have to support everything JavaScript can do. Where familiarity conflicts with speed, reliability or safety, those three win, and the error message explains the Loha way.

**Goal for version 1:** small like C, and complete like C. You may write a little more code, but you can build any program without waiting for a new version. Later versions only add convenience.

## A complete program

```ts
type User = { name: string; age: int };

function greet(user: User): string {
  return `Hello ${user.name}`;
}

function birthday(user: mut User): void {
  user.age += 1;
}

function main(): void {
  let user: User = { name: "Sam", age: 30 };
  birthday(mut user);
  print(greet(user));
}
```

## The rules

1. **Variables.** `const` can never change, including its fields. `let` can change. There is no `var`, and no changeable variable outside a function. Parameters and loop variables can't be reassigned.
2. **Numbers.** Use `int` for whole numbers and `float` for decimals. Both are 64-bit. Sized types such as `int32` and `uint8` exist for files, networks and hardware. There is no `number`: writing it gives an error that suggests `int` or `float`.
3. **Arithmetic.** `int` divided by `int` gives an `int`, so `5 / 2` is `2`. Mixing `int` and `float` needs a conversion, such as `float(count)`. A plain number adapts to the other side, so `price * 2` works when `price` is a `float`. There is no `++` or `--`: write `count += 1`. Bitwise operators work as in C.
4. **Other basic types.** `string`, `boolean`, arrays such as `int[]`, a built-in `Map<string, int>`, and object types. There is no `any`.
5. **Conditions.** An `if` needs a real `boolean`. Compare with `===` and `!==`.
6. **Functions.** Written as in TypeScript, with parameter and return types required. A call shows when it changes or gives away an object, as in `birthday(mut user)` or `save(own user)`. There are no classes: object types hold data and functions do the work.
7. **Functions as values.** A named function can be passed to another function, as in `sort(mut users, byAge)`. It can’t capture variables from around it.
8. **Missing values.** Write `User | null`, and check for `null` before using the value. There is no `undefined`.
9. **Choices.** Use union types with `switch`. The compiler reports any case you forgot.
10. **Errors.** A function that can fail says so with `throws`. The caller must handle the error with `catch` or pass it on with `try`.
11. **Ownership.** Each object has one owner and is freed when that owner goes out of scope. The Ownership section shows how this works.
12. **Modules.** `import` and `export` work as in TypeScript, one module per file.
13. **Layout.** Statements end with a semicolon, and the bodies of `if`, `else`, `while` and `for` always have braces. The program starts in `function main(): void`.

## Loops

There are two loops. `for...of` goes through a list or a range, and `while` runs until a condition is false. `break` and `continue` work in both.

```ts
for (const name of ["Ann", "Bo"]) {
  print(name);
}

for (const i of range(0, 10)) {
  print(i);          // 0 to 9
}

let tries = 0;
while (tries < 3) {
  tries += 1;
}
```

The three-part `for (let i = 0; ...)`, `for...in`, `do...while` and `forEach` are left out, because these two loops cover the same cases.

### What runs first

A statement runs from left to right, as in TypeScript: values in a call, both sides of an operator, and positions such as `grid[a()][b()]`. In `list[a()] = b()` the position comes first, then the value, then the change. `&&` and `||` skip the right side when the left side decides.

A statement cannot change the variable that one of its own places is in, as in `grid[0][next(mut grid)]`. TypeScript and Rust would do different things there, so it is an error.

## Ownership in three words

| You write | The function may | Can the caller still use it? |
| --- | --- | --- |
| `user: User` | Read it | Yes |
| `user: mut User` | Read and change it | Yes |
| `user: own User` | Keep it or destroy it | No |

Assigning an object to a new name also moves it. Use `.clone()` when you want a second copy. Numbers, booleans and strings can be reused freely.

```ts
// error: L0301
type User = { name: string; age: int };

function main(): void {
  let a: User = { name: "Sam", age: 30 };
  let b = a;     // b owns the object now
  print(a.name); // error: a was moved to b
}
```

### Reading part of an object

Only assigning a whole variable moves it. Reading a field or an array item borrows it, so nothing is taken out of the object.

```ts
type User = { name: string };

function show(users: User[]): void {
  const first = users[0]; // borrows: users still owns it
  print(first.name);
  let copy = users[0].clone(); // a second, separate object
}
```

While `first` is in use, `users` can be read but not changed. A `let` that borrows can move on to look at something else, as in `node = node.next`, but it cannot change what it looks at.

To really take something out:

- `own user.tags` takes one field and gives up the rest of `user`.
- `take(mut node.next)` empties a place that can be `null` and leaves `null` behind.
- `list.remove(i)`, `list.pop()` and `map.take(key)` give the item back.

### Limits

- A borrowed object can’t be stored in another object or returned. That is what lets Loha avoid Rust’s lifetime syntax.
- One call can’t change an object and also read it, as in `f(mut users, users[0])`.

Loha checks these rules itself, so its own error messages explain them.

## Text

A decimal number is shown as in TypeScript, such as `0.1`, `1e+21` and `NaN`.

A `string` never changes, and copying one is cheap. `text.length` and `text[i]` count bytes (UTF-8), so both are instant. `text[i]` is a `uint8`. Compare it with a one-character text, as in `text[i] === "a"`. `text.characters()` gives the characters one by one. Join text with `+`, or put values into it with backticks.

## Unions

There are three kinds, and all of them work with `switch`:

- a type or nothing: `User | null`
- object types told apart by `kind`, such as `Shape` below
- a choice of fixed texts: `type Color = "red" | "blue"`, which is used where TypeScript has `enum`

A field that every part of a union has with the same type can be used without checking the `kind`.

Other mixes, such as `int | string`, are not in version 1.

A `switch` on a union covers every case or has a `default`. On numbers and text it always has a `default`. A case that is not empty ends with `break;` or leaves the function, except the last one.

## Errors and missing cases

```ts
function loadPort(path: string): int throws FileError | ParseError {
  const text = try readFile(path);
  return try parseInt(text);
}

type Shape =
  | { kind: "circle"; radius: float }
  | { kind: "square"; size: float };

function area(shape: Shape): float {
  switch (shape.kind) {
    case "circle":
      return 3.14159 * shape.radius * shape.radius;
    case "square":
      return shape.size * shape.size;
  }
}
```

### Throwing and catching

An error is an object type with a `kind`. `throw` ends the function with one. `try` passes an error on to the caller. `catch` after a call handles it, either with a value to use instead or with a block. When the call gives a value, that block has to leave: with `return`, `throw`, `break` or `continue`. A `catch` with a block is only allowed for a whole statement.

```ts
type TooBig = { kind: "too big"; most: int };

function parsePort(text: string): int throws ParseError | TooBig {
  const port = try parseInt(text);
  if (port > 65535) {
    throw { kind: "too big", most: 65535 };
  }
  return port;
}

function main(): void {
  const port = parsePort("80") catch 8080;

  const other = parsePort("x") catch (error) {
    print(`not a port: ${error.kind}`);
    return;
  };
  print(port + other);
}
```

`ParseError`, `FileError` and `NetworkError` are built in.

## Enough to build anything

Each thing people build in C has one way to do it in version 1.

| Need | Version 1 answer |
| --- | --- |
| Lists, stacks, queues, buffers | Arrays that can grow |
| Lookup by name | Built-in `Map` |
| Trees and linked lists | An object type that contains itself, such as `children: TreeNode[]` or `next: Item \| null` |
| Graphs and shared data | One array of items that refer to each other by position |
| Callbacks and sorting | Named functions passed as values |
| Files, input, arguments, time | A small standard library |
| Networking | TCP in the standard library, with many connections at once |
| Graphics, databases, hardware | Call an existing C library with `extern`, inside `unsafe`. C can call named Loha functions back |
| Raw memory | Raw pointers, only inside `unsafe` |

## Built-in functions

`docs/GUIDE.md` lists all of them with examples.

- **Lists:** `push`, `pop`, `insert`, `remove`, `append`, `clear`, `reverse`, `slice`, `includes`, `indexOf`, `join`, and the functions `sort`, `swap` and `filled(length, value)`.
- **`Map`:** `new Map<K, V>()`, `get`, `set`, `has`, `delete`, `take`, `keys`, `clear` and `size`. Keys keep the order they were added in. This is the only use of `new`.
- **Text:** the methods of TypeScript where they fit, plus `characters`, `bytes` and `textFromBytes`.
- **Numbers:** `Math`, `parseInt` and `parseFloat`.
- **Outside the program:** files, input, arguments, the environment, other programs, time and TCP. `watch` and `waitReady` let one program serve many connections.

A program can declare its own function with the name of a built-in one, except `print`, `range` and `assert`. The names of built-in types cannot be reused.

## Graphs and shared data

Version 1 has no `shared` type. Items live in one array and refer to each other by position.

```ts
type Place = { name: string; roads: int[] };

function printRoads(places: Place[], from: int): void {
  for (const to of places[from].roads) {
    print(places[to].name);
  }
}
```

This keeps ownership simple and is faster. In a test with 500,000 items and three links each, the array version was built about 3 times faster and read about 25% faster than one with shared owners.

The risk is an old position: after an item is removed, a saved position can point to a different item. Mark items as deleted instead of removing them while links exist. A `shared` type can come later as a convenience.

## Testing that shows the code works

Tests are part of the language, and `loha test` runs them. There are two kinds.

```ts
function pageCount(rows: int): int
  requires rows >= 0 && rows <= 1000000000
  ensures result * 25 >= rows
{
  return (rows + 24) / 25;
}

test "25 rows fit on one page" {
  assert(pageCount(25) === 1);
}
```

- **Examples.** A `test` block checks one case you thought of.
- **Promises.** `requires` says what the function accepts and `ensures` says what it guarantees. `loha test` tries many generated inputs, including the extremes, and reports the smallest one it finds that breaks the promise. `loha run` and `--checked` builds also check promises. A plain release build does not. Functions that reach files, the network or C are not called with generated inputs.

A person reviews the short promise, and an AI agent can write the body. This is strong evidence, not a mathematical proof. Full proof can be added later using the same `requires` and `ensures` lines.

## One code format

`loha fmt` gives code the one Loha style, and has no settings. `loha fmt --check` only names the files that differ.

- Two spaces, double quotes, one statement on a line, and blocks that are always opened up.
- One empty line around functions, and never more than one anywhere.
- Line breaks inside a statement stay where the author put them. A list that starts on a new line ends with a separator and closes on its own line.
- `//` comments on lines that follow each other stand in one column.
- Backtick texts stay exactly as they are, also inside `${ }`.
- It never changes what a program does. Code with a syntax error is not touched.

## What each language contributes

| From | Idea |
| --- | --- |
| TypeScript | Syntax, union types, checking for `null` |
| Rust | Ownership, no hidden failures, every case handled |
| Go | A small language, one command-line tool, one code format, simple concurrency |
| C | Predictable memory use, easy calls to existing C libraries |
| Blood | Fast checks and built-in instructions for AI agents |

## Error messages for people and AI agents

Every error says what went wrong, where, why, and how to fix it. `loha check --json` gives the same content to an agent.

```text
error L0301: `a` was moved and can't be used here
  main.loha:3   print(a.name);
  main.loha:2   let b = a;      <- moved here
  fix: write `let b = a.clone();` to keep both
  learn more: loha explain L0301
```

Code that is valid TypeScript but not valid Loha always gets its own error with the Loha version. It never compiles into something different without warning.

## Speed, and why Loha compiles to Rust

Rust output is about as fast as C, so Loha generates Rust and gets a second safety check for free.

| Program (time in ms, lower is better) | C | Rust | Rust, overflow checked | Go | Node |
| --- | --- | --- | --- | --- | --- |
| Prime numbers | 361 | 377 | 461 | 408 | 553 |
| Whole-number maths | 275 | 298 | 448 | 434 | 2,598 |
| Matrix multiplication | 100 | 100 | 266 | 190 | 445 |
| Building and freeing trees | 206 | 212 | 218 | 216 | 538 |
| Physics simulation | 117 | 119 | 120 | 139 | 226 |

Measured on December 29, 2026: median of 7 runs on a 2-core cloud machine, including start-up. The C column is the faster of GCC and Clang. The Rust was written by hand in the style Loha would generate, with array bounds always checked. `bench/` has Loha and handwritten Rust versions of these five programs. On another computer than the table above, Loha was at most 6% slower on these five. `NEXT.md` has six more programs, where maps and counting words are clearly slower than Rust and small texts much faster. Run `bun bench/run.ts` to measure again.

Checking every sum for overflow made one program 2.7 times slower. So there are two modes:

- **`loha run` and `loha test`** stop when a whole number grows too big.
- **`loha build --release`** skips that check, and the number wraps around. Array bounds are still checked, so memory stays safe. Add `--checked` to keep both checks.

The compiler keeps its own middle format between Loha and Rust, so C or another output can be added later.

## Version 1 is ready when

- [x] Five real programs are written in it: a command-line tool, a JSON parser, a text search tool, a small web server and a game loop
- [x] Release builds stay within 10% of handwritten Rust on the five speed tests
- [x] Generated Rust compiles with no `unsafe`, except where the Loha code says `unsafe`
- [x] No error from the Rust compiler reaches the user in any test: every type through every operation, and random changes to the example programs (`bun tests/fuzz.ts`)
- [x] An AI agent that has only read the Loha guide can write and fix a working program

## Left out of version 1

- Classes, methods on your own types, decorators and `eval`
- Arrow functions, `map` and `filter`
- `? :`, `??`, `?.` and `**`
- Your own generic types and functions
- A `shared` type
- Go-style concurrency
- A package manager, and npm packages
- Output to languages other than Rust
