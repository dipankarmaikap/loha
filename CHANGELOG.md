# Changes

Loha is a preview: a version that starts with 0 can still change the language. Changes that need work in your programs are marked **Breaking**.

## 0.1.1

### Fixed

- Joining text could show an error from Rust when the same line also changed an object, as in `"a" + user.name + rename(mut user)`. This now gives error L0306.
- Some decimals ended in another digit than in TypeScript: `204637027.587890625` was shown as `204637027.58789063` instead of `204637027.58789062`.
- On Windows, a server that uses `watchServer` turned visitors away when more than 128 came at once. Loha now lets up to 256 more in while the program is busy.
- On Windows, `loha build hello.loha -o hello` made a file that Windows does not start by name. It now makes `hello.exe`.
- The error for something that is given away in a loop with `own` says that it happened the last time through the loop.
- `throw` in a function without `throws` now says so, instead of asking for the type of the object. Changing a character of a text, comparing a value that can be `null` with `<`, and sorting something that is not an array also have clearer errors.

### Faster

- Checking programs with unions of hundreds of parts, or hundreds of types that contain each other. A union with 1600 parts went from about 4 seconds to 0.2.

## 0.1.0

The first preview, on December 30, 2026: the language in [the guide](docs/GUIDE.md), the commands `run`, `build`, `test`, `check`, `fmt`, `explain` and `doctor`, install commands for Windows, Linux and macOS, and colors for VS Code.
