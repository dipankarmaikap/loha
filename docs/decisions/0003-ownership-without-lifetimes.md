# 3. Ownership without lifetimes

Each object has one owner. Functions read (`User`), change (`mut User`) or take (`own User`).

- Assigning a whole variable moves it. Reading a field or item borrows it. A `let` that borrows can move on (`node = node.next`), because walking a list needs that. Without this second rule, `const first = users[0]` would have to pull the user out of the array, and walking a list would be impossible.
- A borrowed object cannot be stored or returned, so no lifetime syntax is needed. Functions return a position or a clone instead.
- Loha checks borrows itself, at least as strictly as Rust, on the middle format. Otherwise users would see Rust errors.
- There is no shared ownership in version 1. Graphs use an array and positions.
