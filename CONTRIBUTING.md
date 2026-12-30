# Contributing

Thank you for looking at Loha. It is a preview, so the most useful help is trying it and telling us where you got stuck.

## Report a bug

[Open an issue](https://github.com/dipankarmaikap/loha/issues/new/choose) with the smallest program that shows it, what you expected, and what `loha doctor` prints. These are always bugs, whatever the program looks like:

- Error L0902, or any message from Rust.
- A program that prints something else than the same code in TypeScript, without an error or a line in [the guide](docs/GUIDE.md) about it.
- An error whose `fix:` line does not help.

For security problems, see [SECURITY.md](SECURITY.md).

## Suggest a change to the language

Open an issue before writing code. Loha stays small on purpose, so say which program is hard to write today. The rules are in [SPEC.md](SPEC.md), and [docs/decisions](docs/decisions) explains the main choices.

## Change the code

You need [Bun](https://bun.sh), [Rust](https://rustup.rs) and a linker.

```sh
bun install
bun run typecheck
bun test
bun run loha run examples/hello.loha
```

[AGENTS.md](AGENTS.md) shows how the compiler is built up and has the rules for every change, for people and AI agents alike. The most important ones:

- A bug fix starts with a test that fails.
- Test a feature together with `null`, changes, moves, loops and early exits, not only alone.
- An error from Rust must never reach the user.

After a change to the checker or the Rust output, also look for new problems with random programs. Each takes a number of seconds and a seed:

```sh
bun tests/flow.ts 60
bun tests/generate.ts 60
bun tests/fuzz.ts 60
```

`bun tests/mutate.ts ownership.ts` breaks the checker on purpose, one condition at a time, and lists what no test noticed. It takes some minutes.

Unless you say otherwise, what you contribute is offered under [MIT](LICENSE-MIT) and [Apache 2.0](LICENSE-APACHE), like the rest of Loha.
