# 7. How values look in Rust

- **Objects that contain themselves** are kept in `Deep`, which frees them through a queue. Rust frees nested objects by recursion, and a list of 1,000,000 items overflowed the stack. This costs about 6% on a program that only builds and frees trees.
- **A borrowed `T | null`** is always `Option<&T>`, so a plain object can be passed where a nullable one is expected without copying it.
- **Text** is a literal, up to 22 bytes kept in place, or a shared `Rc<String>`. Short text needs no memory of its own, which made a program with many small texts 8 times faster than one with Rust's `String`. Adding to the end happens in place when nothing else uses the text.
- **`Map`** keeps the order of its keys, as in TypeScript. This also makes programs give the same output every time. The order costs an extra step for each lookup.
- **The hash of a `Map`** is a quick one with a random start. If a key ever needs more than 2000 steps, which chance does not explain, that `Map` starts again with the slower hash of Rust's own `HashMap`, which nobody can predict.
- **`main`** runs on its own thread with 256 MB for calls. Functions that can call themselves check that there is room left, so a program always ends with a Loha error. Output is collected and written in large pieces, unless a person is watching.
- **Names** get a prefix, so Loha names never clash with Rust words.
