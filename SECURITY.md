# Security

## Report a problem

Please do not open a public issue for a security problem. On GitHub, open the **Security** tab of this repository and choose **Report a vulnerability**. Only the maintainer can read it.

Say which version you use (`loha --version`), on which system, and the smallest program that shows the problem. Loha is a preview, so an answer can take some days.

Only the newest version gets fixes.

## What counts

- A program without `unsafe` that reads or writes memory it should not, or uses something that was freed.
- A list, `Map`, file or network function that a visitor or a file can use to do more than the program allows.
- `loha` running or overwriting something it should not while it checks, builds or formats code.
- The install commands or the files on the releases page.

A program that stops with a Loha error, or an error that shows Rust code, is a normal bug: please [open an issue](https://github.com/dipankarmaikap/loha/issues).

## Good to know

- `loha run` and `loha test` run the program, with everything your user account may do. Only run code that you trust.
- Inside `unsafe`, and in C libraries, nothing is checked.
- Plain release builds do not stop when a whole number grows too big. Add `--checked` when numbers come from outside.
