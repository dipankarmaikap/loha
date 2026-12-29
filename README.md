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

Loha is at an early stage, but everything in version 1 works: objects with one owner, unions, errors, lists, maps, several files, files and networking, C libraries and built-in tests.

- [The guide](docs/GUIDE.md) teaches the language.
- [examples/programs](examples/programs) has five real programs, including a JSON parser and a web server.
- [SPEC.md](SPEC.md) describes the rules, and [ROADMAP.md](ROADMAP.md) what was built. [NEXT.md](NEXT.md) lists known gaps and next steps.

## Install

Loha is a preview, so the language can still change. All versions are on the [releases page](https://github.com/dipankarmaikap/loha/releases).

Windows, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/dipankarmaikap/loha/master/install.ps1 | iex
```

Linux and macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/dipankarmaikap/loha/master/install.sh | sh
```

Then open a new terminal and run `loha doctor`. Loha needs [Rust](https://rustup.rs) and a linker, and `doctor` says what is missing.

- **By hand:** download the file for your system, unpack it, and add the folder to your path.
- **Update:** run the install command again.
- **Remove:** delete `%LOCALAPPDATA%\Programs\loha` on Windows or `~/.loha` elsewhere, and take that folder out of your path.
- The programs are not signed yet, so Windows or macOS may warn about a file that you downloaded with a browser.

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

## License

[MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE), whichever you prefer. The files on the releases page contain Bun, whose licenses are in `LICENSE-BUN.md` next to the program. Unless you say otherwise, anything you contribute is offered under both.
