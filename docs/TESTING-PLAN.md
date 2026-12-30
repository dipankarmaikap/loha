# Testing plan: finding the bugs we do not know about

**Status:** all steps are done since December 30, 2026. The bugs below were in commit `4695d07` and are fixed, except the slow `rustc` in part G, which we cannot change. For whoever picks this up, person or AI agent. Read `AGENTS.md` first.

## Short answer

- The tests check each feature alone. Almost every bug we found sits where **two features meet**, such as a null check and a change in the same condition.
- Running a line in a test does not prove it is right. The tests run 99.7% of the lines in `ownership.ts`, and several bugs still involve it.
- So the plan is not "write more examples". It is to let the computer write programs that combine features, and to compare them with an answer that does not come from Loha.

## How the earlier bugs were found

| How | What it found | Why the tests had missed it |
| --- | --- | --- |
| Changing small pieces of working programs at random (`tests/fuzz.ts`) | A file with tests but no `main` showed an error from `rustc` | Every example had a `main` |
| Writing real programs, also by an agent that only read the guide | `list.append(list.clone())` was refused | Examples show one rule each, real programs mix them |
| Every type with every operation (`tests/matrix.test.ts`) | Combinations nobody had written by hand | A person picks the types they think of |
| Measuring, then changing one thing at a time | `scan` was 30% slower because of where Rust placed the code | Tests check answers, not time |

## Why the tests missed the bugs below

| Test | What it cannot see |
| --- | --- |
| `errors`, `guide` | One mistake per program. Shows that a rule works, rarely that it is too weak |
| `matrix` | Always the same straight line of code. It also **skipped** `pop` for types that can be null, and `pop` was broken there (bug B6) |
| `fuzz.ts` | Starts from our own examples, so it stays close to them. Checked and release builds share the same Rust writer, so a wrong answer looks the same in both |
| `cli` | Very few cases for files, folders and paths |

As a check, conditions in the compiler were broken on purpose. In `ownership.ts` 23 of 59 such changes went unnoticed, and 26 of 65 in a sample of `checker.ts`. This ran without `rustc`, and some of the changes do no harm, so the real gap is smaller.

## Bugs found, and fixed since

"Yes" means it was found by the investigation and then reproduced a second time with a separate program. "Once" means only the investigation ran it. "Read" means it was seen in the code and not run.

### A. The checker is wrong and the program crashes

The most serious group. The program stops with a Rust message instead of a Loha error. It does not read wrong memory.

| | Program | Checked |
| --- | --- | --- |
| A1 | `if (x !== null && clear(mut x)) { print(x); }` A change on the right of `&&` or `\|\|` does not cancel what was known before. Also with a union's `kind`. `checker.ts`, `learn` and the code for `&&` | Yes |
| A2 | `case 1: if (c) { x = null; break; } x = 5; break;` What is known at an early `break` in a `switch` is forgotten | Yes |

### B. Loha accepts it, Rust refuses it (L0902)

| | Program | Checked |
| --- | --- | --- |
| B1 | `if (x !== null) { x += 1; }` Also for fields and text. **Very common code, fix first** | Yes |
| B2 | `if (bad) { eat(own u); exit(1); } print(u.name);` Loha knows that `exit` never returns, the Rust code does not say so | Yes |
| B3 | `f(mut t, many()[0])` The list is freed too early | Yes |
| B4 | `for (const u of many()) { best = u; } print(best.name);` Should be L0305 | Yes |
| B5 | `const v = p; p.name += v.name;` where `p` is `mut` | Yes |
| B6 | `list.pop()` on a list of `int \| null` | Yes |
| B7 | `c === change(mut c)` with a choice of texts | Yes |
| B8 | A type with 60 `[]`, or 2000 `else if` in a row | Once |

### C. The compiler itself stops

| | Program | Checked |
| --- | --- | --- |
| C1 | `const a = [null, 5];` | Yes |
| C2 | 10,000 brackets or blocks inside each other. 3000 is fine | Once |

### D. Another order than TypeScript, without a warning

This breaks our rule that TypeScript code never quietly means something else.

| | Program | Checked |
| --- | --- | --- |
| D1 | `g[next(mut n)][next(mut n)]` works out the second position first: 3 instead of 2 | Yes |
| D2 | `l[p(0)] = p(1)` runs the right side first | Yes |
| D3 | `two(l[next(mut n)], mut m, next(mut n))` runs the last argument first when the list holds objects. With whole numbers the order is right | Yes |

`SPEC.md` said nothing about order. **Decided:** left to right, as in TypeScript. See `docs/decisions/0010-left-to-right.md`.

### E. The command line

| | What happens | Checked |
| --- | --- | --- |
| E1 | **Loses work:** `loha build a.loha -o a.loha` replaces the source with the program | Yes |
| E2 | On Linux, building a file without `.loha` in its name may do the same without `-o` | Read |
| E3 | `loha test` ends with success and skips the other tests when a test calls `exit(0)` | Yes |
| E4 | `loha run ./main.loha` cannot find `"../lib"`, `loha run main.loha` can | Yes |
| E5 | An internal error whose text contains "linker" tells the user to install a linker | Yes |
| E6 | `loha check a.loha b.loha` ignores the second file | Yes |
| E7 | An error from Bun instead of Loha: `-o` is a folder, the folder does not exist, the program is still running, or two runs of one file at once | Once |
| E8 | On Windows, `./shapes` and `./Shapes` count as two files | Once |

### F. Smaller things

- `const A = 1 << 4;` outside a function is refused (reproduced). The same for `&`, `<` and plain backtick text.
- A variable named `own` cannot be used as `own[0]`.
- In a loop, an inner variable can cancel the null check of an outer one with the same name.
- `[s]` after a check of `s.kind` makes a list of only that part of the union.
- `"ab".repeat(huge)` and `filled(huge, 0)` show a Rust message.
- `-0`, very large and very small numbers print differently from JavaScript. The guide does not say so.

### G. Slow compiling

| Program | Time |
| --- | --- |
| 14, 18, 20 loops inside each other, with an ownership mistake in each | 0.3, 7.6, 32 s in `ownership.ts` (reproduced) |
| 1000 larger functions that call each other in a chain | Loha 0.4 s, `rustc` 18 s (reproduced). 1000 tiny functions build in 2 s |
| 5000 of them | Loha 3 to 4 s. `rustc` was not done after 100 s (once) |
| 16, 20, 22 calls in a row through function fields | 0.2, 1.2, 6.3 s in `checker.ts` (once) |

## What held up

Each of these was run once by the investigation:

- 180 random programs (16,467 statements) gave the same answers as a JavaScript version, apart from printing `-0`. Known order bugs were kept out.
- About 275,000 small programs with conditions and loops. Every failure was A1 or A2. None used a moved value or an old view.
- 95,404 broken source files: no crash and no hang. They missed C1, so this is not proof.

**Not tested:** networking, `extern` and pointers, memory over a long time, and Linux and macOS beyond the normal test run.

## The plan

In this order. Write each check **before** fixing the bugs it should find: a check that does not find a known bug is not good enough. Commit it together with the fix, so that the tests stay green.

### Step 1. The known bugs

- [x] A test for every bug above, in `tests/together.test.ts` and `tests/cli.test.ts`. They failed before the fixes.
- [x] All of A to F.
- [x] The slow parts of Loha itself in G: 20 loops inside each other went from 32 s to under 0.1 s, and writing the Rust code for 5000 functions from 2.3 to 0.3 s.
- [x] `rustc` still needs about 18 s for 1000 larger functions that call each other in a chain. **Left as it is:** the time is spent inside `rustc`. Without any optimizing it is still a third, and dividing the work does not help. Real programs do not look like this.

### Step 2. Random conditions and loops

- [x] `tests/flow.ts` makes small programs with `if`, `switch`, loops, `&&`, `||`, changes and moves. For each one Loha accepts, a JavaScript version looks for a null, a wrong `kind`, a moved value or an old view. It needs no `rustc`, so it tries hundreds of programs a second.
- [x] Give each program only a few kinds of statement, chosen at random. A version that always mixed all of them missed A2 in 170,000 programs.
- **Result:** in commit `4695d07` it finds A1, A2 and B4 within 40 seconds, and nothing after the fixes.

### Step 3. Random typed programs compared with JavaScript

- [x] `tests/generate.ts` builds a program one statement at a time, keeps what Loha accepts, runs it in both builds, and compares the output with the same program in JavaScript.
- **Result:** within 30 seconds it finds a program that `rustc` refuses in commit `4695d07`. It is slow, because `rustc` builds every program twice: about 30 programs a minute on a computer with 4 cores.

### Step 4. A wider matrix

- [x] Remove the exception for `pop`. The one for `Map` stays, because a `Map` cannot hold `null`.
- [x] Add for every type: `+=`, use after a check, a value without a name next to a `mut` argument, use through a view, a change inside `&&`, and `exit` after a move.

### Step 5. The command line

- [x] Test a table of cases: `./` and `../`, spaces, wrong capitals, output on top of the source, folders, two runs at once, `exit` in a test.
- [x] Any unexpected error inside `loha` becomes a Loha error that asks for a bug report.

### Step 6. Break the compiler on purpose

- [x] `tests/mutate.ts` turns conditions in `src/check` off one at a time and runs the tests. A change that nobody notices gets a test, or an entry in `harmless` with the reason.
- **Result:** the first runs left 143 changes that no test noticed: 31 of 97 in `ownership.ts`, 27 of 54 in `names.ts`, 30 of 39 in `constant.ts` and 55 of 545 in `checker.ts`. Now none are left: each got a test, or a reason in the script why it does no harm. It also found code that could never run, which is gone, and some unclear errors.
- **Works when** the number of unnoticed changes goes down each time.

### Step 7. Same meaning, same answer

- [x] `tests/same.test.ts` gives everything in the example programs another name, puts every block in one more block, and stores values in a variable first. The programs must still be accepted and print the same.
- **Result:** no bug found.

### Step 8. Size

- [x] Tests with a time limit for loops inside each other and calls in a row, the two cases that grew without end.
- [x] Code that goes deeper than anyone writes gets error L0115 instead of a crash.
- [x] Doubling eleven kinds of programs takes at most 2.5 times as long in Loha's own stages. Also in `tests/same.test.ts`.
- **Result:** found that unions with many parts, and long chains of types, took four times as long. A union with 1600 parts went from about 4 to 0.2 seconds.

### Step 9. Every night

- [x] GitHub runs steps 2 and 3 for an hour each night and shows the seed (`.github/workflows/nightly.yml`). Every push runs 20 seconds of step 2 and 60 of step 3.
- [x] Every find becomes a small test that stays. The first night, December 30, 2026, found joined text with a change in it, and decimals exactly between two short ones. See `tests/together.test.ts` and `tests/run.test.ts`.

## Rules from now on

1. A new feature is tested **together with** null checks, changes, moves, loops and early exits, not only alone.
2. An exception in a test needs a reason next to it. The missing `pop` case hid a real bug.
3. A bug is fixed only when the check that should have found it finds it too.
4. Compare with an answer that does not come from Loha, such as JavaScript.
