# What to look at next

Four documents go into more detail:

- `docs/TESTING-PLAN.md`: the bugs that were found, why the tests missed them, and how to find the rest.
- `docs/SPEED-REPORT.md`: why some programs are faster or slower than Rust.
- `docs/SPEED-PLAN.md`: how to get faster than plain Rust behind the scenes, and how to prove that nothing breaks. The testing plan is done, so this can start.
- `docs/RELEASE-PLAN.md`: name, version, installing, editor, formatting and documents. It can go before the speed plan.

## Done since version 1 was first complete

- Printing and joining text without making extra texts. Short texts need no memory of their own.
- A faster `Map` that protects itself against chosen keys.
- One program can serve many connections: `watch`, `watchServer`, `waitReady`, `setTimeLimit`.
- C can call Loha functions.
- `replaceFile`, `renameFile`, `makeFolder`, `deleteFolder`, `environment`, `runProgram`.
- Fields that every part of a union shares can be used without checking the `kind`.
- Running out of room for calls gives a Loha error with the line, in every build.
- Clear errors for arrow functions and for `catch` without a name.
- The fuzzer also runs programs, and compares checked with release builds.
- About 30 bugs where two features meet, and two new checkers that look for more: `tests/flow.ts` and `tests/generate.ts`.
- Statements run from left to right, as in TypeScript, and decimal numbers print as in TypeScript.
- All steps of the testing plan: the checker is broken on purpose to see whether the tests notice, and programs that mean the same are treated the same.

## Speed now

Fastest of 7 to 25 runs in ms, on December 29, 2026, Windows. Measure again with `bun bench/run.ts`.

| Program | Rust | Loha | Loha compared with Rust |
| --- | --- | --- | --- |
| primes, maths, matrix, physics, scan | | | within 2% |
| trees | 397 | 421 | 6% slower |
| sorting | 324 | 344 | 6% slower |
| lines | 76 | 86 | 13% slower |
| words | 75 | 106 | 40% slower |
| intmap | 103 | 191 | 85% slower |
| small texts | 1101 | 136 | 8 times faster |

## Still open for version 1

- [ ] Sending waits for a slow visitor until the time limit.

## Leave for later versions

These make programs shorter or use more cores, but do not make new kinds of programs possible on one core: tasks that run at the same time as in Go, your own generic types, functions that capture variables, a `shared` type, `? :` and `??`, a package manager, HTTP and TLS built in.
