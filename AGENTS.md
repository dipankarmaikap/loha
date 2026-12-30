# Working on Loha

Read `docs/GUIDE.md` to write Loha, `SPEC.md` for the rules and `ROADMAP.md` for what is built and what is next. `docs/decisions/` explains the main choices.

## How the compiler works

`source → lexer → parser → checker → middle format → Rust source → rustc`

| Folder | Job |
| --- | --- |
| `src/syntax` | Lexer, parser, syntax tree. Also catches TypeScript that Loha leaves out |
| `src/check` | `names.ts` finds declarations in all files, `checker.ts` checks types and builds the middle format, `ownership.ts` checks moves and borrows on it, `builtins.ts` lists what is built in |
| `src/format` | `loha fmt`. Works on tokens, with notes from the parser about what each bracket means |
| `src/ir` | The middle format. Knows nothing about syntax or Rust |
| `src/backend/rust` | Writes Rust. `runtime.ts` is the Rust code put in front of every program |
| `src/diagnostics` | Error codes, explanations and how errors look |
| `src/compiler` | Joins the stages |
| `src/cli` | The `loha` command. The only place that uses Bun, files or `rustc` |

## Rules

- After a change to the checker or the Rust output, also run these. Each takes a number of seconds and a seed.
  - `bun tests/flow.ts`: small programs with conditions, loops and early exits. Finds a wrong proof in the checker. The fastest one.
  - `bun tests/generate.ts`: typed programs, compared with the same program in JavaScript. Finds wrong values and a wrong order.
  - `bun tests/fuzz.ts`: changed examples. Finds programs that Loha accepts and Rust refuses.
- After a change to `src/check`, `bun tests/mutate.ts ownership.ts` (or another file there) breaks each condition and lists what no test noticed. Add a test, or a reason why it does no harm.
- What Loha says some 400 small programs is in `tests/messages.txt`. After changing a message, run `UPDATE=1 bun test tests/messages.test.ts` and read the difference.
- Test a feature together with checks for `null`, changes, moves, loops and early exits, not only alone. `tests/together.test.ts` has examples.
- An exception in a test needs its reason next to it.
- Measure speed with `bun bench/run.ts`. Release builds must stay within 10% of the handwritten Rust.
- `bun run typecheck` and `bun test` must pass. The tests run real programs, so `rustc` must be installed.
- Syntax follows TypeScript where that fits. Speed, reliability and safety come before familiarity.
- Keep the language small. Do not add anything that is not in `SPEC.md`; change the spec first. Ask the user before changing syntax they have not agreed to.
- Follow the order in `ROADMAP.md`, and tick steps when they are done.
- Code that is valid TypeScript but not valid Loha gets its own error with the Loha version. It must never compile into something different without warning.
- An error from `rustc` must never reach the user. If one can, the checker is missing a rule.
- Generated Rust has no `unsafe`, except where the Loha code says `unsafe`.
- Every error code has an entry in `src/diagnostics/codes.ts` with a wrong and a right example. Tests check both.
- Every feature needs a test that runs a program, in both checked and release mode where they differ.
- Write a short decision record when a choice would be hard to guess from the code.
