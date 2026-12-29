/**
 * Every error code, with the text for `loha explain`.
 *
 * L01xx reading the text · L02xx valid TypeScript, not Loha · L03xx ownership
 * L04xx names and types · L05xx files · L06xx while the program runs · L07xx failures
 * L08xx C and raw memory · L09xx the toolchain
 *
 * `bad` must produce its own code and `good` must compile: tests check both.
 * `bad` is null when a source file cannot show the error at compile time.
 */
export interface Explanation {
    title: string
    why: string
    bad: string | null
    good: string | null
}

const inMain = (body: string) => `function main(): void {\n  ${body.split("\n").join("\n  ")}\n}`

export const explanations = {
    L0101: {
        title: "Unexpected character",
        why: "This character has no meaning in Loha outside of text and comments.",
        bad: inMain("let a = 1 # 2;"),
        good: inMain("let a = 1 + 2;"),
    },
    L0102: {
        title: "Text is not closed",
        why: "Text in quotes must end on the line where it starts. Use backticks for text over several lines.",
        bad: inMain('print("hello);'),
        good: inMain('print("hello");'),
    },
    L0103: {
        title: "Comment is not closed",
        why: "A comment that starts with /* must end with */.",
        bad: `${inMain("print(1);")}\n/* open`,
        good: `${inMain("print(1);")}\n/* closed */`,
    },
    L0104: {
        title: "Unknown escape",
        why: "After a backslash, text can contain n, t, r, 0, a quote, a backtick, $, a backslash, xHH, uHHHH or u{...}.",
        bad: inMain('print("\\q");'),
        good: inMain('print("\\n");'),
    },
    L0105: {
        title: "Number is not written correctly",
        why: "Numbers look like 42, 1_000, 0xff, 0b101, 3.14 or 1.5e9.",
        bad: inMain("let a = 0x;"),
        good: inMain("let a = 0xff;"),
    },
    L0110: {
        title: "Something else was expected here",
        why: "The code does not follow Loha's grammar at this point.",
        bad: inMain("let = 5;"),
        good: inMain("let a = 5;"),
    },
    L0111: {
        title: "Missing semicolon",
        why: "Statements end with a semicolon, so a line break can never change what the code means.",
        bad: inMain("let a = 5\nprint(a);"),
        good: inMain("let a = 5;\nprint(a);"),
    },
    L0112: {
        title: "Missing braces",
        why: "The body of if, else, while and for is always in braces, so it is clear what belongs to it.",
        bad: inMain("if (true) print(1);"),
        good: inMain("if (true) { print(1); }"),
    },
    L0113: {
        title: "Statement outside a function",
        why: "A file contains only declarations. The program starts in main.",
        bad: `print(1);\n${inMain("print(2);")}`,
        good: inMain("print(1);\nprint(2);"),
    },
    L0114: {
        title: "This statement does nothing",
        why: "A statement must do something, such as call a function or change a variable.",
        bad: inMain("let a = 1;\na + 1;"),
        good: inMain("let a = 1;\na += 1;"),
    },
    L0115: {
        title: "Code goes too deep",
        why: "Blocks and values can be 100 levels inside each other, types 20 levels, and 500 operators, calls or `else if` can follow each other. That is far more than people write, and it keeps the compiler safe from code that never ends.",
        bad: inMain(`print(${"(".repeat(101)}1${")".repeat(101)});`),
        good: inMain("print((1));"),
    },
    L0201: {
        title: "There is no number type",
        why: "Whole numbers and decimals behave differently and have different speed, so Loha asks which one you mean.",
        bad: inMain("let a: number = 1;"),
        good: inMain("let a: int = 1;"),
    },
    L0202: {
        title: "There is no var",
        why: "let and const cover every case and have simpler scope rules.",
        bad: inMain("var a = 1;"),
        good: inMain("let a = 1;"),
    },
    L0203: {
        title: "Use === and !==",
        why: "In JavaScript == converts values before comparing. Loha never converts silently, so it only has === and !==.",
        bad: inMain("print(1 == 1);"),
        good: inMain("print(1 === 1);"),
    },
    L0204: {
        title: "There is no ++ or --",
        why: "Loha has one way to change a number, and it is always a statement of its own.",
        bad: inMain("let a = 1;\na++;"),
        good: inMain("let a = 1;\na += 1;"),
    },
    L0205: {
        title: "This kind of loop is not in Loha",
        why: "for...of and while cover the same cases.",
        bad: inMain("for (let i = 0; i < 3; i += 1) { print(i); }"),
        good: inMain("for (const i of range(0, 3)) { print(i); }"),
    },
    L0206: {
        title: "This TypeScript feature is not in Loha",
        why: "Loha keeps the language small. Each thing has one way to do it.",
        bad: inMain("print(true ? 1 : 2);"),
        good: inMain("if (true) { print(1); } else { print(2); }"),
    },
    L0207: {
        title: "There is no undefined",
        why: "Loha has one missing value, null, and variables always start with a value.",
        bad: inMain("let a = undefined;"),
        good: inMain("let a = 0;"),
    },
    L0208: {
        title: "Use print",
        why: "print writes one line of output. There is no console object.",
        bad: inMain("console.log(1);"),
        good: inMain("print(1);"),
    },
    L0209: {
        title: "Function is missing a type",
        why: "Parameters and results always have types, so a function can be understood and checked on its own.",
        bad: `function twice(a) { return a * 2; }\n${inMain("print(twice(2));")}`,
        good: `function twice(a: int): int { return a * 2; }\n${inMain("print(twice(2));")}`,
    },
    L0301: {
        title: "Used after it was moved",
        why: "Each object has one owner. Assigning it to a new name, or passing it with own, gives it away.",
        bad: `type User = { name: string; age: int };
function main(): void {
  let a: User = { name: "Sam", age: 30 };
  let b = a;
  print(a.name);
}`,
        good: `type User = { name: string; age: int };
function main(): void {
  let a: User = { name: "Sam", age: 30 };
  let b = a.clone();
  print(a.name);
}`,
    },
    L0302: {
        title: "This is not yours to take",
        why: "Something that is lent to a function, or that is part of another object, cannot be kept, returned or stored elsewhere.",
        bad: `type User = { name: string; age: int };
function first(users: User[]): User { return users[0]; }
function main(): void {
  print(first([{ name: "Sam", age: 30 }]).name);
}`,
        good: `type User = { name: string; age: int };
function first(users: User[]): User { return users[0].clone(); }
function main(): void {
  print(first([{ name: "Sam", age: 30 }]).name);
}`,
    },
    L0303: {
        title: "The call must show what happens",
        why: "A reader should see at the call whether a function changes or keeps an object, without looking the function up.",
        bad: `type User = { name: string; age: int };
function save(user: own User): void { print(user.name); }
function main(): void {
  let user: User = { name: "Sam", age: 30 };
  save(user);
}`,
        good: `type User = { name: string; age: int };
function save(user: own User): void { print(user.name); }
function main(): void {
  let user: User = { name: "Sam", age: 30 };
  save(own user);
}`,
    },
    L0304: {
        title: "This is only for reading",
        why: "A parameter without mut, and a name for part of another object, can look at the object but not change it.",
        bad: `type User = { name: string; age: int };
function birthday(user: User): void { user.age += 1; }
function main(): void {
  let user: User = { name: "Sam", age: 30 };
  birthday(user);
}`,
        good: `type User = { name: string; age: int };
function birthday(user: mut User): void { user.age += 1; }
function main(): void {
  let user: User = { name: "Sam", age: 30 };
  birthday(mut user);
}`,
    },
    L0305: {
        title: "What this looks at has changed",
        why: "A name for part of an object is only good until the object changes, because the part may have moved or gone.",
        bad: `function main(): void {
  let list = [[1], [2]];
  const first = list[0];
  list.push([3]);
  print(first.length);
}`,
        good: `function main(): void {
  let list = [[1], [2]];
  list.push([3]);
  const first = list[0];
  print(first.length);
}`,
    },
    L0306: {
        title: "Changed and used in one step",
        why: "When one step changes an object and also uses it, the result would depend on which happens first.",
        bad: `function add(to: mut int[], from: int[]): void { to.push(from.length); }
function main(): void {
  let list = [1];
  add(mut list, list);
}`,
        good: `function add(to: mut int[], from: int[]): void { to.push(from.length); }
function main(): void {
  let list = [1];
  const copy = list.clone();
  add(mut list, copy);
}`,
    },
    L0307: {
        title: "This marker has no use here",
        why: "mut and own say something about an object in a call. Numbers and text can always be reused, and a new value has no other owner.",
        bad: `function main(): void {
  const a = 1;
  const b = own a;
  print(b);
}`,
        good: `function main(): void {
  const a = 1;
  const b = a;
  print(b);
}`,
    },
    L0308: {
        title: "A view cannot keep a new object",
        why: "This variable was declared as a name for part of another object. Nothing would own the new one.",
        bad: `type User = { name: string; age: int };
function main(): void {
  let users: User[] = [{ name: "Sam", age: 30 }];
  let at = users[0];
  at = { name: "Kim", age: 31 };
  print(at.name);
}`,
        good: `type User = { name: string; age: int };
function main(): void {
  let users: User[] = [{ name: "Sam", age: 30 }];
  let at = users[0].clone();
  at = { name: "Kim", age: 31 };
  print(at.name);
}`,
    },
    L0309: {
        title: "This cannot be copied",
        why: "A network connection exists once. Two copies would both try to close it.",
        bad: `function both(connection: Connection): void { const second = connection.clone(); }
function main(): void {
  
}`,
        good: `function one(connection: Connection): void { }
function main(): void {
  
}`,
    },
    L0401: {
        title: "Unknown name",
        why: "A name must be declared before it is used, in this block or one around it.",
        bad: inMain("print(total);"),
        good: inMain("let total = 1;\nprint(total);"),
    },
    L0402: {
        title: "Name is already taken",
        why: "A name can be declared once in each block. The names of built-in types, print, range and assert cannot be reused.",
        bad: inMain("let a = 1;\nlet a = 2;"),
        good: inMain("let a = 1;\nlet b = 2;"),
    },
    L0403: {
        title: "Wrong type",
        why: "Loha never converts a value to another type silently.",
        bad: inMain('let a: int = "1";'),
        good: inMain("let a: int = 1;"),
    },
    L0404: {
        title: "Two kinds of number are mixed",
        why: "A hidden conversion can lose digits, so conversions are written out. Plain literals such as 2 adapt by themselves.",
        bad: inMain("let count = 3;\nprint(count * 1.5);"),
        good: inMain("let count = 3;\nprint(float(count) * 1.5);"),
    },
    L0405: {
        title: "Condition is not a boolean",
        why: "Treating 0 or empty text as false hides mistakes. Say what you want to compare.",
        bad: inMain("let a = 1;\nif (a) { print(a); }"),
        good: inMain("let a = 1;\nif (a !== 0) { print(a); }"),
    },
    L0406: {
        title: "Operator does not work on this type",
        why: "Each operator works only on the types it makes sense for.",
        bad: inMain("print(true + false);"),
        good: inMain("print(true && false);"),
    },
    L0407: {
        title: "Wrong number of arguments",
        why: "A call gives exactly one value for each parameter.",
        bad: inMain("print(1, 2);"),
        good: inMain("print(`${1} ${2}`);"),
    },
    L0408: {
        title: "A path has no return",
        why: "A function that promises a result must return one whichever way it runs.",
        bad: `function sign(a: int): int { if (a < 0) { return -1; } }\n${inMain("print(sign(1));")}`,
        good: `function sign(a: int): int { if (a < 0) { return -1; } return 1; }\n${inMain("print(sign(1));")}`,
    },
    L0409: {
        title: "This value cannot change",
        why: "A const, a loop variable and a parameter keep the value they start with.",
        bad: inMain("const a = 1;\na = 2;"),
        good: inMain("let a = 1;\na = 2;"),
    },
    L0410: {
        title: "Number does not fit",
        why: "Every number type has a smallest and a largest value.",
        bad: inMain("let a: uint8 = 300;"),
        good: inMain("let a: uint16 = 300;"),
    },
    L0411: {
        title: "Not inside a loop",
        why: "break and continue act on the loop around them.",
        bad: inMain("break;"),
        good: inMain("while (true) { break; }"),
    },
    L0412: {
        title: "Program has no main",
        why: "A program starts in `function main(): void`.",
        bad: "function start(): void { print(1); }",
        good: inMain("print(1);"),
    },
    L0413: {
        title: "This cannot be called",
        why: "Only functions can be called.",
        bad: inMain("let a = 1;\na();"),
        good: inMain("let a = 1;\nprint(a);"),
    },
    L0414: {
        title: "Unknown type",
        why: "The basic types are int, float, boolean, string, void, and sized numbers such as int32 and uint8.",
        bad: inMain("let a: integer = 1;"),
        good: inMain("let a: int = 1;"),
    },
    L0415: {
        title: "Constant is not known in advance",
        why: "A const outside a function is worked out while compiling, so it cannot call functions.",
        bad: `function one(): int { return 1; }\nconst A = one();\n${inMain("print(A);")}`,
        good: `const A = 60 * 60;\n${inMain("print(A);")}`,
    },
    L0416: {
        title: "These types cannot be combined",
        why: "A union is a type with null, objects told apart by a fixed kind, or a choice of texts.",
        bad: `type Id = int | string;
function main(): void {
  
}`,
        good: `type Id = { kind: "number"; value: int } | { kind: "name"; value: string };
function main(): void {
  
}`,
    },
    L0417: {
        title: "Field does not match the type",
        why: "An object has exactly the fields its type lists.",
        bad: `type User = { name: string; age: int };
function main(): void {
  let user: User = { name: "Sam", age: 30 };
  print(user.nme);
}`,
        good: `type User = { name: string; age: int };
function main(): void {
  let user: User = { name: "Sam", age: 30 };
  print(user.name);
}`,
    },
    L0418: {
        title: "Case continues into the next one",
        why: "Forgetting break is a common mistake, so each case has to say how it ends.",
        bad: `function main(): void {
  switch (1) {
    case 1:
      print(1);
    default:
      print(2);
  }
}`,
        good: `function main(): void {
  switch (1) {
    case 1:
      print(1);
      break;
    default:
      print(2);
  }
}`,
    },
    L0419: {
        title: "Not every case is handled",
        why: "A switch covers every possible value, so adding a new one later shows every place that must change.",
        bad: `type Color = "red" | "blue";
function show(color: Color): void {
  switch (color) {
    case "red":
      print(1);
  }
}
function main(): void {
  show("red");
}`,
        good: `type Color = "red" | "blue";
function show(color: Color): void {
  switch (color) {
    case "red":
      print(1);
      break;
    case "blue":
      print(2);
  }
}
function main(): void {
  show("red");
}`,
    },
    L0420: {
        title: "This might be null",
        why: "A value that can be missing has to be checked before it is used.",
        bad: `type User = { name: string; age: int };
function show(user: User | null): void { print(user.name); }
function main(): void {
  show(null);
}`,
        good: `type User = { name: string; age: int };
function show(user: User | null): void { if (user !== null) { print(user.name); } }
function main(): void {
  show(null);
}`,
    },
    L0421: {
        title: "The type is not clear",
        why: "Empty arrays, new objects and null can have many types, so say which one you mean.",
        bad: `function main(): void {
  let list = [];
}`,
        good: `function main(): void {
  let list: int[] = [];
}`,
    },
    L0422: {
        title: "Type contains itself",
        why: "An object that always contains another one of the same type would never end.",
        bad: `type Node = { value: int; next: Node };
function main(): void {
  
}`,
        good: `type Node = { value: int; next: Node | null };
function main(): void {
  
}`,
    },
    L0423: {
        title: "Case is handled twice",
        why: "Only the first of two equal cases can ever run.",
        bad: `function main(): void {
  switch (1) {
    case 1:
    case 1:
      break;
    default:
  }
}`,
        good: `function main(): void {
  switch (1) {
    case 1:
    case 2:
      break;
    default:
  }
}`,
    },
    L0424: {
        title: "The kind has to be checked first",
        why: "Only some of the objects in this union have the field, or it has different types in them.",
        bad: `type Shape = { kind: "circle"; radius: float } | { kind: "square"; size: float };
function show(shape: Shape): void { print(shape.radius); }
function main(): void {
  
}`,
        good: `type Shape = { kind: "circle"; radius: float } | { kind: "square"; size: float };
function show(shape: Shape): void { if (shape.kind === "circle") { print(shape.radius); } }
function main(): void {
  
}`,
    },
    L0501: {
        title: "File not found",
        why: "An import names a file next to this one, without .loha at the end.",
        bad: `import { a } from "./missing";
function main(): void {
  
}`,
        good: null,
    },
    L0502: {
        title: "This file does not export that name",
        why: "Only declarations marked with export can be used in other files.",
        bad: null,
        good: null,
    },
    L0601: {
        title: "Whole number grew too big",
        why: "The result does not fit in its type. loha run and --checked builds stop here. A plain release build wraps around.",
        bad: null,
        good: null,
    },
    L0602: {
        title: "Division by zero",
        why: "Dividing a whole number by zero has no result. The program stops in every mode.",
        bad: null,
        good: null,
    },
    L0603: {
        title: "Shift is too far",
        why: "A shift must be at least 0 and less than the number of bits in the type.",
        bad: null,
        good: null,
    },
    L0604: {
        title: "Converted number does not fit",
        why: "The value is outside the range of the new type. A plain release build wraps whole numbers and uses the nearest value for decimals.",
        bad: null,
        good: null,
    },
    L0701: {
        title: "A failure is not handled",
        why: "This function can fail. Every call says what happens then, so no failure goes unnoticed.",
        bad: `function main(): void {
  print(parseInt("1"));
}`,
        good: `function main(): void {
  print(parseInt("1") catch 0);
}`,
    },
    L0702: {
        title: "Failure is not declared",
        why: "A function lists every way it can fail after throws.",
        bad: `function port(text: string): int { return try parseInt(text); }
function main(): void {
  print(port("1"));
}`,
        good: `function port(text: string): int throws ParseError { return try parseInt(text); }
function main(): void {
  print(port("1") catch 0);
}`,
    },
    L0703: {
        title: "This catch gives no value",
        why: "The variable needs a value even when the call fails.",
        bad: `function main(): void {
  const a = parseInt("1") catch (error) { print(error.text); }
  print(a);
}`,
        good: `function main(): void {
  const a = parseInt("1") catch (error) { print(error.text); return; }
  print(a);
}`,
    },
    L0704: {
        title: "Nothing can fail here",
        why: "try and catch are only for calls to functions that say throws.",
        bad: `function main(): void {
  const a = try 1;
}`,
        good: `function main(): void {
  const a = 1;
}`,
    },
    L0705: {
        title: "This cannot be thrown",
        why: "An error is an object with a fixed kind, so that the caller can tell errors apart.",
        bad: `function f(): void throws string { }
function main(): void {
  
}`,
        good: `type Missing = { kind: "missing"; name: string };
function f(): void throws Missing { throw { kind: "missing", name: "a" }; }
function main(): void {
  f() catch (error) { print(error.name); }
}`,
    },
    L0801: {
        title: "This needs unsafe",
        why: "Loha cannot check C code or raw addresses. unsafe marks the lines a person has to check.",
        bad: `extern function abs(x: int32): int32;
function main(): void {
  print(abs(-1));
}`,
        good: `extern function abs(x: int32): int32;
function main(): void {
  unsafe { print(abs(-1)); }
}`,
    },
    L0802: {
        title: "This type cannot go to C",
        why: "C knows numbers, boolean and pointers. Loha's own types look different in memory.",
        bad: `extern function puts(text: string): int32;
function main(): void {
  
}`,
        good: `extern function puts(text: Pointer<uint8>): int32;
function main(): void {
  
}`,
    },
    L0605: {
        title: "Position is outside the list",
        why: "Positions go from 0 to one less than the length. The program stops in every mode, so it never reads other memory.",
        bad: null,
        good: null,
    },
    L0606: {
        title: "Text is cut inside a character",
        why: "Positions in text count bytes, and some characters take more than one.",
        bad: null,
        good: null,
    },
    L0607: {
        title: "A promise was broken by the caller",
        why: "The function says what it accepts with requires, and this call gave something else. Checked by loha run, loha test and --checked.",
        bad: null,
        good: null,
    },
    L0608: {
        title: "A promise was broken by the function",
        why: "The result does not match what the function guarantees with ensures. Checked by loha run, loha test and --checked.",
        bad: null,
        good: null,
    },
    L0609: {
        title: "An assert was false",
        why: "The program expected this to be true.",
        bad: null,
        good: null,
    },
    L0610: {
        title: "Too many calls inside each other",
        why: "Each call that has not finished needs memory. This usually means that a function calls itself without an end.",
        bad: null,
        good: null,
    },
    L0611: {
        title: "Too much memory",
        why: "The program asked for a text or a list that does not fit in the memory of this computer. Check how its size is worked out.",
        bad: null,
        good: null,
    },
    L0612: {
        title: "A test ended the program",
        why: "`exit` would end the test run, and hide the tests that come after it. Test the function that decides, instead of the one that calls `exit`.",
        bad: null,
        good: null,
    },
    L0901: {
        title: "Rust is not installed",
        why: "Loha uses the Rust compiler to make the final program. Run `loha doctor` to see what is missing and how to install it.",
        bad: null,
        good: null,
    },
    L0902: {
        title: "Mistake in the Loha compiler",
        why: "Loha accepted the program but produced Rust code that does not compile. This is a bug in Loha, not in your code.",
        bad: null,
        good: null,
    },
} satisfies Record<string, Explanation>

export type Code = keyof typeof explanations
