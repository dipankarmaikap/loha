# 11. One code format

`loha fmt` has one style and no settings, as in Go.

- **It works on tokens, not on the syntax tree.** The tree has no comments, parentheses or line breaks. The parser notes what each bracket and special word means (`Layout` in `parser.ts`), so the formatter never has to guess whether `{` starts a block or an object.
- **Line breaks inside a statement stay.** Breaking lines at a fixed width needs many more rules, and small changes then move many lines. Go made the same choice. It can be added later.
- **Blocks always open up**, also short ones. Otherwise there would be two styles for the same code.
- **Backtick texts are not touched**, because nearly every character in them counts.
- **The result is read again before it is written.** If the syntax tree or a comment is different, the file stays as it was and the user gets an internal error. Losing code is the worst thing this command could do.
- **Line endings stay** as the file has them, because Git on Windows changes them.
