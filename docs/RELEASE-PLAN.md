# Release plan: from this repository to something anyone can install

**Status:** started on December 29, 2026. License, version, `--version`, `doctor`, `fmt` and the VS Code colors are done. **0.1.0 is out as a preview since December 30, 2026.** Next: the owner tries it on another computer, and what gets in the way goes into 0.1.1.

**For 0.1.1:**

- [x] On Windows, `loha build hello.loha -o hello` made a file without `.exe`, which Windows does not start by name. The guide shows this command.
- [x] The two bugs from the first nightly search, and a server on Windows that turned visitors away. See `CHANGELOG.md`.

**Finished means:** someone who has never spoken to us installs the language on a clean computer, follows the guide and builds a small program without help.

## Decisions for the owner

| Decision | Suggestion | Why |
| --- | --- | --- |
| Name | **Loha**, decided on December 29, 2026 | See below |
| Version | **0.1.0**, decided on December 29, 2026 | 0.0.1 sounds like it does not work yet. 1.0 promises that programs keep working after updates, which is too early |
| License | **MIT and Apache 2.0** together, decided on December 29, 2026 | As Rust does. Without one, nobody else could legally use the code |
| Is it called a preview? | Yes, in the first lines of the README | Honest, and leaves room to change the syntax |

"Version 1" in `SPEC.md` is the plan for the language. The release number is separate. 1.0.0 follows when people other than us have built real programs and the syntax has been stable for a while.

### The name

**Loha** is iron in Hindi. Programs become Rust on their way to native code, and rust is what happens to iron. The name is short, the command is `loha`, files end in `.loha`, and the error codes keep their `L`.

Checked on December 29, 2026:

| Where | Result |
| --- | --- |
| Other languages called Loha, or `.loha` files | None found |
| npm and crates.io | `loha` is free on both |
| GitHub | `loha` is someone's account and `loha-dev` is taken. `loha-lang` is free |
| `loha.com`, `loha.dev`, `loha.org` | All taken |
| Same word elsewhere | LoHa, a way to train AI models. LokaScript, a language for web pages |

- [ ] Check trademarks and the VS Code store.
- [ ] Reserve the name on npm and crates.io, and the GitHub account `loha-lang`, if we want them.

## 1. Installing

A test on Windows showed that `bun build --compile` makes one file that runs programs, and that needs no Bun on the user's computer. Files for Linux and macOS can be built too, but have not been run yet.

| Fact | What it means |
| --- | --- |
| The file is about 160 MB, because Bun is inside | Offer it compressed. Acceptable for a preview |
| Users still need Rust, and Rust needs a linker | **The hardest part of installing.** On Windows that is a large download from Microsoft |

- [x] A GitHub workflow that builds files for Windows, Linux (x64 and ARM) and macOS (Intel and ARM) when a version tag is pushed, runs the command-line tests with each file, and adds checksums. In `.github/workflows/release.yml`. It makes a draft, which a person publishes.
- [x] The file has Bun inside, so `LICENSE-BUN.md` goes with it.
- [x] An install command for each system that downloads the right file, checks it and adds it to the path: `install.ps1` and `install.sh`. The steps by hand are in the README. Downloading was tried on Windows only.
- [x] A `doctor` command that checks for Rust and the linker, and says exactly what to install. The advice for a missing linker has not been tried on a computer without one yet.
- [x] `--version` and `--help`.
- [ ] Decide on the oldest Rust version that works, test with it, and give a clear error for older ones.
- [x] How to update and how to remove it.
- [ ] Windows and macOS warn about programs that are not signed. Signing costs money, so for the preview explain the warning instead.

Later: Homebrew, winget, npm. Also later: bringing Rust along, so that users install nothing else.

## 2. Editor

People judge a language by its first minutes in an editor.

- [x] **Before the release:** a VS Code extension with colors for the code, comments and brackets. It is in `editors/vscode`.
- [ ] Put it in the VS Code store. This needs a publisher account.
- [ ] **Soon after:** errors while typing. `check --json` already gives everything that is needed.
- [ ] **Later:** completion, going to a definition, and renaming, through a language server.
- [ ] Colors on GitHub need many public projects first. Until then, mark code blocks as `ts`, as the guide does.

## 3. Formatting and lint

- [x] **Before the release:** a `fmt` command with one style and no settings, as in Go. See `docs/decisions/0011-one-code-format.md`.
  - Checked in `tests/format.test.ts`: formatting twice changes nothing, and a formatted program produces the same Rust, apart from line numbers.
- [ ] **No separate lint tool.** What is certainly wrong is already an error. Later, `check` can warn about unused variables, unused imports and code that is never reached.
- [ ] For our own TypeScript code: choose one formatter and check it on GitHub.

## 4. Documents

- [x] **README:** what it is, a short program, how to install, five minutes to a first program, what works, what does not, and honest speed numbers with the system they were measured on.
- [x] **Guide:** its examples are tested. It starts with installing.
- [ ] **A page for each error**, made from `src/diagnostics/codes.ts`.
- [ ] **For AI agents:** one short file with the rules and common mistakes, because no model has seen this language. Test it with an agent that sees nothing else, as was done for the guide.
- [x] `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, and forms for reporting a bug.
- [ ] Turn on private security reports on GitHub, which `SECURITY.md` points to: Settings, then Advanced Security.
- [ ] Move plans that only matter to us out of the way of new visitors.
- [ ] Repository: description, topics, link to the guide.

A website can wait until the README is not enough.

## 5. Before pressing the button

- [ ] No known bug that gives a wrong result or shows a Rust error.
- [ ] All tests pass on all three systems, and a long fuzz run finds nothing. Commit `69f963d` passed on all three. GitHub often has no free Mac, so macOS does not decide the result there. Look at it by hand before a release.
- [ ] On a **clean** Windows, Linux and macOS: install, write a program, build it, run it, remove everything. Virtual machines are fine.
- [ ] Two people who did not work on it do the same with only the README. Write down every place where they stop.
- [ ] The files on the release page are the ones that were tested.

## Order

1. Fix the bugs from the testing plan.
2. ~~Decide on license and version.~~ Done.
3. ~~`--version`, `doctor`, `fmt`, and colors in VS Code.~~ Done.
4. ~~The workflow that builds the files, and the install commands.~~ Done.
5. README and the other documents. Only the pages for errors and the file for AI agents are left.
6. The checks above, then release 0.1.0 as a preview.

The speed plan can come after the release. Correct and easy to install matters more to the first users than faster.
