# Speed plan: faster than plain Rust, without giving anything up

**Status:** not started. For whoever picks this up, person or AI agent. Read `AGENTS.md` first, then `docs/SPEED-REPORT.md` for the measurements behind this plan.

## The idea

Rust gives a simple default and lets a skilled person do better by hand. Loha's compiler writes the Rust, so it can choose the better way for everyone. The person writing Loha sees nothing: no new syntax, no setting, no warning.

"Faster than Rust" here means faster than Rust written in the plain way. A skilled Rust programmer can do the same tricks by hand. Always say it like that.

## What must never change

A step that breaks one of these is not finished, however fast it is.

1. **The same result.** Every program prints the same and ends the same way as before.
2. **No `unsafe`** in generated code, unless the Loha program asks for it.
3. **No memory errors**, and long lists can still be freed.
4. **The same errors.** Positions, promises and too many calls are still checked, with the same code and line.
5. **No new rules for the user.** If a trick does not fit a program, the compiler quietly uses the normal way.
6. **No program gets clearly slower or uses much more memory.** See the limits below.

## The steps

One step at a time, each in its own commit, so that it can be measured and taken back alone.

### Step 0. Measure properly first

- [ ] Run `bench/run.ts` on Linux and macOS too. All numbers so far are from Windows, which is slow at handing out memory.
- [ ] Add peak memory to `bench/run.ts`.
- [ ] Add programs that are bad for each trick below, not only programs that are good for it.
- [ ] Save the results from before any change, to compare with.

### Step 1. Use memory again for objects that contain themselves

- **Now:** 416 ms for `trees`, plain Rust 396. **Target:** near 110, which a safe program written by hand reached.
- **How:** when such an object is no longer needed, keep its empty box and fill it for the next object of that type. The compiler already knows which types contain themselves.
- **Where:** `Deep` in `runtime.ts`, and the type declarations in `emit.ts`.
- **What can go wrong:** boxes kept for too long, so set a limit. Freeing a list of millions of items. Objects freed while the program is ending. Slower programs that build once and never free.
- **Test with:** a list of 2,000,000 items, a tree that grows and shrinks many times, a program that makes many objects once, and `loha test`, where a stopped test must not leave anything broken behind.

### Step 2. A better sort

- **Now:** 318 ms for `sorting`, plain Rust 290. **Target:** near 133, which Rust's own sort reached inside Loha.
- **How:** improve Loha's own sort, or use Rust's when it is certain that the order makes sense, such as numbers and text.
- **What can go wrong:** Rust's sort may stop the program when a compare function contradicts itself. Loha's must not. Equal items must keep their order.
- **Test with:** random lists compared with a simple, slow sort; compare functions that contradict themselves or always give the same answer; lists that are already sorted, reversed, or all equal.

### Step 3. One search for `get` and the `set` after it

- **Now:** 186 ms for `intmap`, Rust 103. **Target:** near 141.
- **How:** the compiler sees `map.get(key)` followed by `map.set(key, ...)` and remembers the place.
- **What can go wrong:** the key or the `Map` changes in between, also through a function call, a loop or a `catch`. If the compiler is not certain, it searches twice, as now.
- **Test with:** every way to change the key or the `Map` between the two calls, and the random `Map` test that already exists.

### Step 4. Look for more places where memory is requested for nothing

- [ ] `split` in a loop: give views of the text when the parts are not kept.
- [ ] Lists whose final size is known: ask for the memory once.
- [ ] A `.clone()` of something that is never used again: move it instead.
- [ ] Very small lists: keep the items in place, as short texts already do.

These are ideas. None has been measured. Measure a version changed by hand first, and stop if the gain is small.

### Not without the user's decision

A memory manager of our own reached 71 ms on `trees`, but needs `unsafe` in the runtime. That breaks rule 2.

## How to prove that a step works

Every step passes all of these before it stays:

| Question | How to check | Passes when |
| --- | --- | --- |
| Is it faster? | `bun bench/run.ts 25` before and after, on all three systems | The target program is at least 10% faster on at least one system |
| Is anything slower? | The same run, all programs | Nothing is more than 3% slower. Repeat doubtful ones, because single runs vary by that much |
| Does it use more memory? | Peak memory before and after | At most 10% more, or a written reason |
| Is the result the same? | Build each program with the trick on and off, and compare what it prints, its errors and its exit code | No difference, in checked and release builds |
| Also for programs nobody thought of? | `bun tests/fuzz.ts`, extended to compare on and off, for 10 minutes | No problems |
| Is it safe? | `bun test`, and look for `forbid(unsafe_code)` in the output | All pass |
| Is the reason right? | Turn off only this trick and measure again | The gain disappears |
| Would a test notice a mistake? | Break the trick on purpose, for example by keeping a box that is still used | At least one test fails |

This needs one thing that does not exist yet: **a hidden switch for each trick**, used only by tests and measurements, such as `compile(..., { without: ["reuse"] })`. Build it together with step 1.

If a step does not reach its target, take it out and write down what was learned in `docs/SPEED-REPORT.md`. That is a good result too.

## When to start

After the bugs found through `docs/TESTING-PLAN.md` are fixed. Making a compiler clever before it is known to be right makes mistakes harder to find.
