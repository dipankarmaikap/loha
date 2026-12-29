# 9. Many connections without tasks

One loop waits for whichever connection is ready: `watch(connection, id)` and `waitReady(ms)`. The language needs nothing new, and texts do not have to be safe to share between threads.

- **The program picks the numbers**, so it can use them as keys in a `Map` or positions in a list. Nothing has to be borrowed while waiting.
- **Safe Rust has no function that waits for several connections.** The runtime starts a small thread for each watched connection. It only looks whether something arrived and never touches a value of the program. This is fine for thousands of connections, not for hundreds of thousands.
- **Each arrival is told once**, until the program takes it. A slow program is not flooded.
- **Sending still waits.** `setTimeLimit` keeps a visitor who does not read from holding up the others for long.

Tasks that run on several cores can come later and do not conflict with this.
