# 4. Numbers

- `int` and `float` have 64 bits. `int64` and `float64` are other names for them.
- Nothing converts by itself, except that a plain number takes the type it is used with. `5 / 2` is always `2`, even when the result goes into a `float`; that is an error, not `2.5`.
- `loha run` stops when a result does not fit. `--release` wraps around, because checking every sum made one test 2.7 times slower. `--checked` keeps the checks.
- In a release build, a shift uses only the low bits of its distance, and a decimal that is too big becomes the nearest whole number.
- Division by zero stops in every mode.
- Operators bind in the same order as in TypeScript.
