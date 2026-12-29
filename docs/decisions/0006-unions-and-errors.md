# 6. Unions and errors

- Unions are limited to `| null`, object types with a `kind`, and fixed texts. Each one maps to a plain Rust `Option` or `enum`, with no hidden type information while running.
- Fixed texts replace `enum`.
- A function that can fail says so with `throws`. Failures are ordinary results in the generated Rust, not exceptions, so they are cheap and always visible at the call.
- The form of `throw` and `catch` in `SPEC.md` is a proposal until it is built in step 3.
