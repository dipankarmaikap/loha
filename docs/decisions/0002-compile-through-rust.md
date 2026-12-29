# 2. Compile through Rust

The compiler is written in TypeScript, runs on Bun, and produces one Rust file that `rustc` turns into a program.

- Rust output is about as fast as C, and `rustc` checks memory safety a second time.
- Generated code starts with `forbid(unsafe_code)` until a program uses `unsafe` itself.
- The checker builds Loha's own middle format first, so another output can be added later. It keeps the shape of the program, with nested blocks and loops, because Rust has the same shape. `rustc` does the optimizing.
- The Rust compiler's errors are never shown. If `rustc` rejects our output, the user sees L0902, which says it is a bug in Loha.

The cost is that people need Rust installed, and that builds take as long as `rustc` does. Unchanged programs are not built again.
