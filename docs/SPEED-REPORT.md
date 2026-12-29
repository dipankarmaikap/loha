# Speed report: where Loha can be faster than Rust

Written December 29, 2026. Nothing here is implemented. All times are the fastest of 9 to 25 runs, in ms, **on Windows only**.

## In short

- Most of the time in `trees`, and in Rust's version of the small-text and sorting programs, is spent **asking the system for memory**, not doing work.
- Small texts are 8 times faster than plain Rust because Loha stopped asking for memory for them.
- The same idea works for trees, **without `unsafe`**: 416 ms becomes about 110 ms, while plain Rust takes 396.
- For `Map`, about half of the gap can be closed. The rest is the price of keeping keys in order.

This is the pattern to follow: Rust gives you the simple default and lets you do better by hand. Loha can choose the better way for everyone, because its compiler writes the code.

## Why small texts are so fast

A Rust `String` always keeps its letters in a separate piece of memory. Making one asks the system for that piece, and dropping it gives the piece back. The test program does this many millions of times.

Loha keeps up to 22 letters inside the value itself. Short texts are very common (names, numbers, words), so most never ask for memory. To check that this is the real cause, I gave the Rust version a faster way to get memory: it went from 1108 to 225 ms, still slower than Loha's 137.

A careful Rust programmer can do the same with extra libraries. Loha does it by default.

## Trees: from 6% slower to more than 3 times faster

Each part of a tree needs its own piece of memory, so this program is nearly all memory requests.

| Version | ms |
| --- | --- |
| Loha today | 416 |
| Plain Rust | 396 |
| Loha without the check for too many calls | 415 |
| Loha without the queue that frees long lists safely | 402 |
| **Pieces are kept and used again, safe Rust, written by hand** | **110** |
| Loha with its own memory manager, needs `unsafe` | 71 |
| Plain Rust with that same memory manager | 50 |

- The safety features cost almost nothing here: about 14 ms for the queue, 1 ms for the call check.
- **The safe version** keeps the box of an object that is no longer needed and fills it again for the next one. Loha knows every type that contains itself, so the compiler can write this for each of them.
- **The `unsafe` version** is faster and would help every kind of object and list. It breaks the rule that generated code has no `unsafe`, so it is a choice for you, not a detail.

Open points for the safe version:

- Kept boxes use memory until the program ends or something else of that type needs them. It needs a limit.
- 110 ms was measured with a small program written by hand, not with Loha's real output.
- Freeing long lists must keep working through the queue.

## Sorting: about 2 times faster

| Version | ms |
| --- | --- |
| Loha today | 318 |
| Plain Rust | 290 |
| Loha with Rust's own sort | 133 |

Loha uses its own sort when you pass a function that compares, because Rust's may stop the program when that function contradicts itself. That costs more than half of the time.

Loha then beats plain Rust because the rows contain short texts, not because it sorts better.

Before switching, find a way to keep the promise that a wrong compare function never stops the program. For example, improve Loha's own sort so that it compares and moves the way Rust's does.

## Map: about half of the gap

| Version | ms |
| --- | --- |
| Rust, with `entry` | 103 |
| Rust, look up and then set | 111 |
| Loha today | 186 |
| Loha, one search for `get` and the `set` after it | 141 |
| Rust with a quick hash | 71 |

- **One search:** programs often call `get(key)` and then `set(key, ...)`. The compiler can see this and search once. It must prove that the key and the `Map` do not change in between.
- **What remains is probably the order of the keys.** Loha finds a position first and then the item, so it reads two places in memory. Keeping the order was a choice: it matches TypeScript, and programs print the same every time. I would keep it.

## Counting words and printing

- **Words (103 against 76):** the Rust version points into the text and copies nothing. A faster memory manager did not help Loha here (108). Looking into this further means checking how `split` could give views instead of copies.
- **Lines (86 against 76):** small, and the cause is not known yet. A likely one is that each `print` first has to find where output is collected.

## Numbers and arrays

These are level with Rust, because the machine code is nearly the same. There is little to win without larger changes, such as proving that a position is always inside the list so the check can go.

## What I would do, in this order

`SPEED-PLAN.md` turns this into steps with checks.

| Step | Expected result | Effort | Risk |
| --- | --- | --- | --- |
| 1. Measure on Linux and macOS | Know which gains are real elsewhere | Small | None |
| 2. Use boxes again for objects that contain themselves | `trees` about 3 times faster than Rust | Medium | Memory that is kept too long |
| 3. A better sort | Up to 2 times faster | Small to medium | Wrong compare functions |
| 4. One search for `get` then `set` | `Map` about 25% faster | Medium | Must prove nothing changed in between |
| 5. Decide about a memory manager with `unsafe` | Everything that makes many objects | Medium | Breaks a rule of the language |

**Step 1 comes first.** Windows is slow at handing out memory. Linux is usually faster at it, so the gains for small texts and trees may be smaller there. "Faster than Rust" is so far only true on Windows, and only against Rust written in the plain way.
