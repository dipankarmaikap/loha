# 1. Familiar syntax, strict language

Loha uses TypeScript syntax because it is comfortable to read and widely known. It does not try to run TypeScript or support all of JavaScript.

- When familiarity conflicts with speed, reliability or safety, those win.
- There is one way to do each thing. `? :`, `++`, `==`, classes and arrow functions are left out.
- Semicolons and braces are required, so a line break never changes the meaning.
- TypeScript that Loha leaves out gets its own error with the Loha version.

An earlier version was closer to C, with manual memory and C and LLVM output. It was replaced in December 2026.
