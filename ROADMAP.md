# Roadmap to version 1

Each step ends with programs that compile and run. A step is done when its tests pass, its examples run, and every new error has an entry in `loha explain`.

- [x] **1. Functions, numbers and text.** All number types, `if`, `while`, `for...of range`, constants, `print`, backtick text, checked and release builds, `loha run`, `build`, `check` and `explain`.
- [x] **2. Objects and ownership.** Object types, `mut` and `own`, moves, borrows, `.clone()`, and freeing without using up the stack.
- [x] **3. Unions and errors.** `null` checks, `switch` that covers every case, text choices, `throws`, `throw`, `try` and `catch`.
- [x] **4. Collections.** Growing arrays, `Map`, text as bytes, functions as values, `sort`.
- [x] **5. More than one file, and the outside world.** `import` and `export`, files, input, arguments, time, TCP, `extern` and `unsafe`.
- [x] **6. `loha test`.** `test` blocks, then `requires` and `ensures` with generated inputs.
- [x] **7. Ready.** The checklist "Version 1 is ready when" in `SPEC.md`.

`NEXT.md` lists what to improve now that version 1 is complete.

## Known limits

- **One core.** A server handles many visitors at once, but a long calculation holds up all of them.
- **Sending waits.** A visitor who does not read can hold up the others until the time limit.
- **Generated inputs.** They find many broken promises, but a promise that only fails for a rare combination can slip through.
