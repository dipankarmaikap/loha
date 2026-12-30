# The Loha guide

Everything you need to write Loha. If you know TypeScript, most of this looks familiar, so read the parts marked **Different** first. Every example here is checked by the tests.

## Install

Windows, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/dipankarmaikap/loha/master/install.ps1 | iex
```

Linux and macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/dipankarmaikap/loha/master/install.sh | sh
```

Open a new terminal and run `loha doctor`. Loha uses Rust and a linker to make programs, and `doctor` says what to install when one is missing. To update Loha, run the install command again.

## Start

```ts
function main(): void {
  print("Hello");
}
```

Save this as `hello.loha`. A program starts in `main`, which takes nothing and returns nothing.

| Command | What it does |
| --- | --- |
| `loha run hello.loha` | Builds and runs. Words after the file go to the program |
| `loha check hello.loha` | Only looks for mistakes. `--json` gives the result to a tool |
| `loha test hello.loha` | Runs the tests and tries the promises |
| `loha build hello.loha --release -o hello` | Makes a fast program, `hello.exe` on Windows. `--checked` keeps the checks for numbers that grow too big |
| `loha fmt .` | Gives all files in the folder the one Loha style. `--check` only names the files that differ |
| `loha doctor` | Checks that Rust and its linker are installed, and says what to do if not |
| `loha explain L0301` | Explains an error, with a wrong and a right example |

## Values

```ts
const limit = 100; // top-level constants are known while compiling

function main(): void {
  const name = "Sam"; // never changes
  let count = 0;      // can change
  count += 1;
  const price = 9.5;              // float
  const total = price * 2;        // a plain number adapts: 19
  const share = float(count) / 3; // int and float need a conversion
  const small: uint8 = 200;
  print(`${name} ${count} ${total} ${share} ${small} ${limit}`);
}
```

- `int` and `float` are 64-bit. Sized types are `int8` to `int64`, `uint8` to `uint64`, `float32` and `float64`. **Different:** there is no `number`.
- `5 / 2` is `2`. Write `5.0 / 2` for `2.5`.
- Convert with the name of the type: `int(2.9)` is `2`, `float(3)`, `uint8(n)`. Text to number: `parseInt(text)` and `parseFloat(text)`, which can fail (see Errors).
- There is no `++`, `? :`, `??`, `?.`, `**`, `var`, `undefined` or `any`.
- `print` takes one value: a number, `boolean` or text. Use backticks to show several.
- Every statement ends with `;`, and `if`, `else`, `while` and `for` always need `{ }`.
- Compare with `===` and `!==`. A condition must be a `boolean`, so write `count !== 0`, not `count`.

## Loops

```ts
function main(): void {
  const names = ["Ann", "Bo"];
  for (const name of names) {
    print(name);
  }
  for (const i of range(0, names.length)) {
    print(`${i}: ${names[i]}`);
  }
  let left = 3;
  while (left > 0) {
    left -= 1;
    if (left === 1) {
      break;
    }
  }
}
```

**Different:** there is no `for (let i = 0; ...)`, `forEach`, `map` or `filter`. The list cannot change while a `for` goes through it.

## Functions

Parameters and results always have types. Functions cannot be inside other functions, and there are no arrow functions, classes or generic types. A named function can be passed as a value.

```ts
type User = { name: string; age: int };

function byAge(a: User, b: User): int {
  return a.age - b.age; // negative: a goes first
}

function apply(n: int, change: (n: int) => int): int {
  return change(n);
}

function double(n: int): int {
  return n * 2;
}

function main(): void {
  let users: User[] = [{ name: "Ann", age: 40 }, { name: "Bo", age: 30 }];
  sort(mut users, byAge);
  print(users[0].name);    // Bo
  print(apply(4, double)); // 8
}
```

## Objects and ownership

**Different.** Every object, array and `Map` has exactly one owner, and is freed when its owner ends. That is why there is no garbage collector. Numbers, `boolean` and `string` are not affected: use them freely.

A parameter says what the function does with an object, and the call shows it:

| Parameter | Call | The function may | The caller can use it after |
| --- | --- | --- | --- |
| `user: User` | `show(user)` | read it | yes |
| `user: mut User` | `rename(mut user)` | read and change it | yes |
| `user: own User` | `save(own user)` | keep it | no |

```ts
type User = { name: string; tags: string[] };

function rename(user: mut User, name: string): void {
  user.name = name;
}

function save(list: mut User[], user: own User): void {
  list.push(own user);
}

function main(): void {
  let saved: User[] = [];
  let user: User = { name: "Sam", tags: ["new"] };
  rename(mut user, "Kim");
  save(mut saved, own user);
  print(saved[0].name);
}
```

Five rules cover almost everything:

1. **Assigning a whole variable moves it.** Use `.clone()` to keep both.

```ts
// error: L0301
function main(): void {
  const a = [1, 2];
  const b = a;
  print(a.length); // write `const b = a.clone();` above
}
```

2. **Reading a field or an item only looks at it.** `const first = users[0];` takes nothing out of `users`. A look ends when the owner changes.

```ts
// error: L0305
function main(): void {
  let lists = [[1], [2]];
  const first = lists[0];
  lists.push([3]);
  print(first.length); // read `lists[0]` again, or make `first` a `.clone()`
}
```

3. **What you only look at cannot be stored or returned.** Return a `.clone()` or a position instead.

```ts
// error: L0302
type User = { name: string };

function first(users: User[]): User {
  return users[0]; // write `users[0].clone()`
}

function main(): void {
  print(first([{ name: "Ann" }]).name);
}
```

4. **To change something, it must be a `let` or a `mut` parameter.** `const` also protects the fields.
5. **One call cannot change an object and look at it too.** Read what you need into a variable first.

To take one field out of an object and give up the rest, write `const tags = own user.tags;`. To take an object out of a place that can be `null`, use `take(mut place)`: it leaves `null` behind.

## Missing values

`User | null` is a user or nothing. Check before using it.

```ts
type Item = { value: int; next: Item | null };

function sum(list: Item | null): int {
  let total = 0;
  let at = list; // looks at one item after another
  while (at !== null) {
    total += at.value;
    at = at.next;
  }
  return total;
}

function main(): void {
  let list: Item | null = null;
  for (const i of range(0, 3)) {
    list = { value: i, next: list }; // the old list moves into the new item
  }
  print(sum(list));
}
```

After the variable changes, check again. A result such as `text.indexOf("a")` is stored in a `const` first and then checked.

## Unions and switch

A union is a set of object types with a fixed `kind`, or a set of fixed texts.

```ts
type Color = "red" | "blue";
type Shape =
  | { kind: "circle"; radius: float }
  | { kind: "box"; width: float; height: float; color: Color };

function area(shape: Shape): float {
  switch (shape.kind) {
    case "circle":
      return Math.PI * shape.radius * shape.radius;
    case "box":
      return shape.width * shape.height;
  }
}

function main(): void {
  const shape: Shape = { kind: "box", width: 2, height: 3, color: "red" };
  print(area(shape));
  if (shape.kind === "box" && shape.color === "red") {
    print("a red box");
  }
}
```

A field that every part has with the same type, such as `line` in a syntax tree, can be read and changed without checking the `kind`.

A `switch` on a union must cover every case or have a `default`. On numbers and text it always needs a `default`. End each case with `break;` or `return`; the last one needs neither. Several `case` lines can share one body.

## Errors

**Different.** Nothing is thrown past a function that does not say so. An error is an object with a `kind`.

```ts
type TooBig = { kind: "too big"; most: int };

function readPort(text: string): int throws ParseError | TooBig {
  const port = try parseInt(text); // `try` passes the error on
  if (port > 65535) {
    throw { kind: "too big", most: 65535 };
  }
  return port;
}

function main(): void {
  const port = readPort("80") catch 8080; // a value to use instead
  print(port);

  const other = readPort("99999") catch (error) {
    switch (error.kind) {
      case "parse":
        print(`${error.text} is not a number`);
        break;
      case "too big":
        print(`at most ${error.most}`);
    }
    return; // must leave, because `other` has no value
  };
  print(other);
}
```

`main` cannot throw, so handle everything there. When the result of a call is not used, the `catch` block may just go on. A `catch` with a block always names the error, as in `catch (error)`.

Some mistakes stop the program with a message instead: a position outside a list, a `slice` that cuts a character in half, dividing a whole number by zero, too many calls inside each other (there is room for 256 MB) and, in checked programs, a number that grows too big.

## Arrays

```ts
function main(): void {
  let list = [3, 1, 2];
  list.push(4);                // at the end
  list.insert(0, 9);           // at a position
  const gone = list.remove(0); // gives the item back
  const last = list.pop();     // `int | null`
  if (last !== null) {
    print(last + gone);
  }
  list[0] = 5;
  sort(mut list); // numbers and text
  swap(mut list, 0, 1);
  list.reverse();
  const part = list.slice(0, 2); // a copy; the end can be left out
  print(part.length);
  print(list.includes(5));
  list.append([7, 8]); // moves all items over
  list.clear();
  const grid = filled(3, filled(3, 0));
  print(grid[2][2]);
  const empty: string[] = []; // an empty list needs a type
  print(empty.length);
}
```

`indexOf` gives `int | null`. `join(", ")` works on `string[]`.

## Map

```ts
type User = { name: string };

function main(): void {
  let ages = new Map<string, int>();
  ages.set("Ann", 40);
  const age = ages.get("Ann"); // `int | null`
  if (age !== null) {
    print(age);
  }
  print(ages.has("Bo"));
  for (const name of ages.keys()) { // in the order they were added
    print(name);
  }
  ages.delete("Ann");
  print(ages.size);

  // An object inside a Map cannot change in place. Take it out and put it back.
  let users = new Map<int, User>();
  users.set(1, { name: "Ann" });
  let user = users.take(1);
  if (user !== null) {
    user.name = "Bea";
    users.set(1, own user);
  }
}
```

## Text

A `string` never changes. **Different:** `text.length` and positions count bytes (UTF-8), and `text[i]` is a `uint8` that you compare with a one-character text, also with `<` and `>=`.

```ts
function main(): void {
  const text = "a,b;c";
  let commas = 0;
  for (const i of range(0, text.length)) {
    if (text[i] === ",") {
      commas += 1;
    }
  }
  print(commas);
  print(text.slice(0, 1)); // `print(text[0])` would show 97
  print(text.split(",").length);
  let out = "";
  out += text.toUpperCase(); // adding to the end is fast
  print(out);
  const place = text.indexOf(";"); // `int | null`
  if (place !== null) {
    print(place);
  }
}
```

Also: `includes`, `startsWith`, `endsWith`, `trim`, `toLowerCase`, `replaceAll(old, new)`, `repeat(n)`, `padStart(length, " ")`, `padEnd`, `characters()` for a `string[]` with one item per character, `bytes()` for a `uint8[]`, and `textFromBytes(bytes)`, which gives `string | null`.

## More than one file

```ts file=shapes.loha
export type Box = { side: int };
export const sides = 4;

export function area(box: Box): int {
  return box.side * box.side;
}
```

```ts
import { Box, area, sides as count } from "./shapes";

function main(): void {
  const box: Box = { side: 3 };
  print(area(box) + count);
}
```

## Built-in functions

Functions marked with an error must be used with `try` or `catch`.

| Function | Result |
| --- | --- |
| `print(value)`, `write(text)`, `printError(text)` | `write` adds no new line |
| `programArguments()`, `readLine()` | `string[]`, `string \| null` (null at the end) |
| `readFile(path)`, `readBytes(path)`, `listFolder(path)` | `string`, `uint8[]`, `string[]`, or `FileError` |
| `writeFile(path, text)`, `writeBytes`, `appendFile`, `deleteFile(path)` | nothing, or `FileError` |
| `replaceFile(path, text)` | Like `writeFile`, but the file never ends up half written |
| `renameFile(from, to)`, `makeFolder(path)`, `deleteFolder(path)` | nothing, or `FileError` |
| `isFile(path)`, `isFolder(path)` | `boolean` |
| `environment(name)` | `string \| null` |
| `runProgram(program, words, input)` | `ProgramResult { code; output; errors }`, or `FileError` when it cannot start |
| `now()`, `clock()`, `sleep(ms)` | the date in milliseconds, a `float` for measuring time, a pause |
| `exit(code)` | ends the program |
| `Math.sqrt`, `floor`, `ceil`, `round`, `trunc`, `pow`, `sin`, `cos`, `tan`, `atan2`, `log`, `exp`, `random` and so on | `float` |
| `Math.abs`, `Math.min(a, b)`, `Math.max(a, b)` | the type you give |
| `listen(host, port)`, `accept(server)`, `connect(host, port)` | `Server`, `Connection`, `Connection`, or `NetworkError` |
| `receive(connection, most)`, `send(connection, text)`, `sendBytes(connection, bytes)` | `uint8[]` (empty at the end), nothing, nothing, or `NetworkError` |

| `setTimeLimit(connection, ms)` | `receive` and `send` fail after this time. 0 means no limit |
| `watch(connection, id)`, `watchServer(server, id)`, `waitReady(ms)` | see below |

The errors are `ParseError { kind: "parse"; text }`, `FileError { kind: "file"; path; message }` and `NetworkError { kind: "network"; message }`.

## Many connections

A `Server` or `Connection` closes when its owner ends. `receive` and `accept` wait, so to serve several visitors, let the program tell you which one is ready:

```ts
type Visitor = { connection: Connection; name: string };

function serve(server: Server): void throws NetworkError {
  let visitors = new Map<int, Visitor>();
  let next = 1;
  try watchServer(server, 0); // 0 stands for the server
  while (true) {
    const id = waitReady(1000); // null after a second without news
    if (id === null) {
      continue;
    }
    if (id === 0) {
      const connection = try accept(server); // does not wait now
      try setTimeLimit(connection, 2000);
      try watch(connection, next);
      visitors.set(next, { connection, name: `visitor ${next}` });
      next += 1;
      continue;
    }
    let visitor = visitors.take(id);
    if (visitor !== null) {
      const bytes = try receive(visitor.connection, 4096);
      if (bytes.length > 0) { // 0 means that they left
        try sendBytes(visitor.connection, bytes);
        visitors.set(id, own visitor);
      }
    }
  }
}
```

You choose the numbers. After `waitReady` gives one, call `accept` or `receive` once: it is not given again before that. In a real server, handle errors for each visitor with `catch`, as `examples/programs/server.loha` does.

## Tests and promises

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

function main(): void {
  print(pageCount(60));
}
```

`loha test` runs each `test`, and calls every function that has promises with up to 1000 generated inputs. It reports the simplest input it finds that breaks one. `loha run` and `--checked` check promises too; a plain release build does not.

## C libraries

```ts
extern function abs(x: int32): int32;

function main(): void {
  unsafe {
    print(abs(-5));
  }
}
```

Name a library with `extern "sqlite3" function ...`, and give its folder with `loha build -L folder`. C takes numbers, `boolean`, `Pointer<T>`, and the name of a Loha function with only such types, which C can then call. Inside `unsafe` there are also `pointerTo(mut value)`, `load(p)`, `store(p, value)`, `offset(p, n)` and `nullPointer()`. Nothing checks these for you.

## When Loha says no

| You want | Write |
| --- | --- |
| `a ? b : c` | `let x = c; if (a) { x = b; }` |
| `x ?? 0` | `let y = 0; if (x !== null) { y = x; }` |
| `(a, b) => a - b` | a named function, passed by name |
| `list.map(f)` | a loop that pushes into a new array |
| A class with methods | a `type`, and functions that take it |
| A graph, or two owners | one array, with positions as links |
| A global variable | an object that you pass as `mut` |

Statements run from left to right, as in TypeScript. Blocks and values can be up to 100 levels inside each other.

Read the `fix:` line of an error first. It is usually the exact change to make.
