# Loha

Loha reads like TypeScript and compiles to a fast native program. It has no garbage collector.

```ts
function greet(name: string, age: int): string {
  return `Hello ${name}, you are ${age}`;
}

function main(): void {
  print(greet("Sam", 30));
}
```

**This is a preview.** You can build real programs with it, but the language can still change.

- [The guide](docs/GUIDE.md) teaches the language.
- [examples/programs](examples/programs) has five real programs, including a JSON parser and a web server.
- [SPEC.md](SPEC.md) describes the rules, and [ROADMAP.md](ROADMAP.md) what was built. [NEXT.md](NEXT.md) lists known gaps and next steps.
- [CHANGELOG.md](CHANGELOG.md) says what is new.

## What works, and what does not

| Works | Not there yet |
| --- | --- |
| Objects with one owner, unions, errors that are part of a function's type | Your own generic types, functions that capture variables |
| Lists, maps, text, several files | A package manager |
| Files, starting programs, TCP servers with many connections | HTTP and TLS built in |
| C libraries, built-in tests with generated inputs | More than one core |
| Formatting, and colors in VS Code | Errors in the editor while you type |

## How fast it is

The fastest of 7 to 25 runs in milliseconds, against plain handwritten Rust, on Windows on December 29, 2026. Measure it yourself with `bun bench/run.ts`.

| Program | Rust | Loha |
| --- | --- | --- |
| Primes, maths, matrix, physics, scan | | within 2% |
| Trees | 397 | 421 |
| Sorting | 324 | 344 |
| Printing lines | 76 | 86 |
| Counting words | 75 | 106 |
| A `Map` with whole numbers | 103 | 191 |
| Many small texts | 1101 | 136 |

## Install

All versions are on the [releases page](https://github.com/dipankarmaikap/loha/releases).

Windows, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/dipankarmaikap/loha/master/install.ps1 | iex
```

Linux and macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/dipankarmaikap/loha/master/install.sh | sh
```

Then open a new terminal and run `loha doctor`. Loha needs [Rust](https://rustup.rs) and a linker, and `doctor` says what is missing. On Windows the linker is a large download from Microsoft.

- **By hand:** download the file for your system, unpack it, and add the folder to your path.
- **Update:** run the install command again.
- **Remove:** delete `%LOCALAPPDATA%\Programs\loha` on Windows or `~/.loha` elsewhere, and take that folder out of your path.
- The programs are not signed yet, so Windows or macOS may warn about a file that you downloaded with a browser.

## Your first program

Save the program at the top of this page as `hello.loha`. Then:

```sh
loha run hello.loha                       # Hello Sam, you are 30
loha build hello.loha --release -o hello  # makes a fast program
```

When Loha refuses a program, the `fix:` line usually says what to write, and `loha explain L0301` explains an error with an example. From here, go on with [the guide](docs/GUIDE.md).

## Work on Loha itself

You need [Bun](https://bun.sh) and [Rust](https://rustup.rs).

```sh
bun install
bun run loha run examples/hello.loha
bun run loha build examples/primes.loha --release -o primes
bun run loha check examples/hello.loha --json
bun run loha test examples/programs/json.loha
bun run loha fmt examples
bun run loha explain L0404
bun run loha doctor
```

`loha run` stops with an error when a whole number grows too big. `loha build --release` is faster and wraps around instead; add `--checked` to keep the checks.

[CONTRIBUTING.md](CONTRIBUTING.md) has the rest, and [SECURITY.md](SECURITY.md) says how to report a security problem.

## License

[MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE), whichever you prefer. The files on the releases page contain Bun, whose licenses are in `LICENSE-BUN.md` next to the program. Unless you say otherwise, anything you contribute is offered under both.
