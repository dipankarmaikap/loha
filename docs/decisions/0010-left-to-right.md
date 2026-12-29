# 10. Left to right, with positions first

Loha runs a statement in the order TypeScript does. Rust does not always: it works out the value of an assignment before the position it goes to, and it refuses a call that changes one argument while others are still being read.

- **The generated code stores positions and values in variables of its own** when a call changes something or a place is written to. The names start with `v0_`, which no Loha variable has. Rust removes them again in a release build, so this costs nothing.
- **A change is made last.** A `mut` argument is only handed over after every other value of the call is known.
- **A place cannot be changed by its own statement**, as in `grid[0][next(mut grid)]` or `state.list[0] = step(mut state)`. JavaScript would keep using the old row or list there, which Loha has already freed. This is error L0306 instead of a different result.
- **What is known after a check follows the same order.** For `a && b`, the checker keeps apart what is known when the answer is yes and when it is no, because `b` may change what `a` checked.
