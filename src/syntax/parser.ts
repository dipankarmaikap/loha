import { diagnostic, type Diagnostic } from "../diagnostics/diagnostic"
import { join, type Span } from "../diagnostics/span"
import type { BinaryOperator, Block, CaseNode, Expression, FunctionNode, ImportNode, Mode, Name, ParameterNode, Program, Statement, TypeNode, VariableNode } from "./ast"
import type { Token } from "./token"

export function parse(tokens: Token[]): { program: Program; diagnostics: Diagnostic[]; layout: Layout } {
    const parser = new Parser(tokens)
    return { program: parser.program(), diagnostics: parser.diagnostics, layout: parser.layout }
}

/**
 * What a token means, where the token alone does not say it. Only the formatter
 * needs this. The parser knows it exactly, so nothing has to guess.
 */
export type Role =
    /** `{` */
    | "block" | "switch" | "fields"
    /** `(`, `[` or `{` around values with commas between them. */
    | "list"
    /** A bracket that belongs to what is in front of it: `a[0]` and `int[]`. */
    | "index"
    /** `<` and `>` around types. */
    | "typeOpen" | "typeClose"
    /** `-`, `!` or `~` in front of a value. */
    | "prefix"
    /** A name with a meaning of its own here, such as `throws` or `mut`. */
    | "word"
    /** `requires` or `ensures`. */
    | "promise"
    /** A `;` that is not needed, and a `}` that lacks one. */
    | "extra" | "unfinished"

/** Both by the position where the token starts. */
export interface Layout {
    roles: Map<number, Role>
    starts: Map<number, "statement" | "case" | "declaration" | "function">
}

/** Thrown to leave the current statement. The statement loops catch it and carry on. */
class Stop extends Error {}

/** The same order as in TypeScript. Higher numbers bind tighter. */
const precedence: Record<string, number> = {
    "||": 1, "&&": 2, "|": 3, "^": 4, "&": 5,
    "===": 6, "!==": 6, "==": 6, "!=": 6,
    "<": 7, ">": 7, "<=": 7, ">=": 7,
    "<<": 8, ">>": 8, ">>>": 8, "+": 9, "-": 9, "*": 10, "/": 10, "%": 10,
}

const assignments: Record<string, BinaryOperator | null> = {
    "=": null, "+=": "+", "-=": "-", "*=": "*", "/=": "/", "%=": "%",
    "&=": "&", "|=": "|", "^=": "^", "<<=": "<<", ">>=": ">>",
}

/** Valid TypeScript that Loha leaves out, with the Loha way. */
const leftOut: Record<string, string> = {
    class: "use an object type for the data and functions for the work",
    interface: "use `type Name = { ... };`",
    enum: 'use a union such as `type Color = "red" | "blue";`',
    namespace: "use one file per module",
    this: "pass the object to the function as a parameter",
    super: "use functions instead of classes",
    async: "write a normal function",
    await: "call the function directly",
    yield: "return an array",
    typeof: "types are always known, so there is nothing to test",
    instanceof: "use a union type with `switch`",
    delete: "use a field that can be `null`",
    finally: "objects are cleaned up automatically",
    with: "write the full name",
    debugger: "use `print`",
    eval: "Loha programs are compiled, so code cannot be made while running",
    "=>": "write a named function and pass its name",
    "?": "use `if` and `else`",
    "?.": "check for `null` first",
    "??": "check for `null` first",
    "**": "multiply, or call a function",
    ">>>": "convert to an unsigned type such as `uint64` and use `>>`",
}

/** Far more than people write, and little enough for every later step, Rust included. */
const limits = { inside: 100, inRow: 500, type: 20 }

class Parser {
    readonly diagnostics: Diagnostic[] = []
    readonly layout: Layout = { roles: new Map(), starts: new Map() }
    private at = 0
    private readonly depth = { inside: 0, type: 0 }

    constructor(private readonly tokens: Token[]) {}

    program(): Program {
        const program: Program = { imports: [], types: [], constants: [], functions: [], tests: [] }
        while (this.current.kind !== "end") {
            const before = this.at
            try {
                this.declaration(program)
            } catch (e) {
                if (!(e instanceof Stop)) throw e
                this.skipDeclaration(before)
            }
        }
        return program
    }

    // Declarations

    private declaration(program: Program): void {
        const token = this.current
        this.starts("declaration")
        if (this.is("import")) return void program.imports.push(this.import())
        const exported = this.take("export")
        if (this.is("function") || this.is("extern")) {
            const declared = this.function(exported)
            if (declared.body !== null) this.layout.starts.set(token.span.start, "function")
            program.functions.push(declared)
        } else if (this.is("const")) {
            program.constants.push({ ...this.variable(), exported })
        } else if (this.is("type")) {
            this.next()
            const name = this.name("a type name")
            if (this.is("<")) this.fail("L0206", "generic types are not in Loha", this.current.span, "write one type for each use")
            this.expect("=")
            program.types.push({ name, type: this.type(), exported })
            this.semicolon()
        } else if (this.is("let")) {
            this.fail("L0113", "a variable outside a function cannot change", token.span, "use `const`, or move it into a function")
        } else if (this.is("default") || (exported && (this.is("{") || this.is("*")))) {
            this.fail("L0206", "only declarations can be exported", this.current.span, "write `export` in front of the function, type or constant")
        } else if (!exported && this.word("test") && this.tokens[this.at + 1]?.kind === "string") {
            this.layout.starts.set(token.span.start, "function")
            this.role("word")
            this.next()
            const name = this.next().text
            const body = this.block()
            program.tests.push({ name, body, span: join(token.span, body.span) })
        } else {
            this.checkUnsupported()
            this.fail("L0113", "only functions, types and constants can be outside a function", token.span, "move this into `main`")
        }
    }

    private import(): ImportNode {
        const start = this.next().span
        if (!this.is("{")) this.fail("L0206", "import each name", start, 'write `import { name } from "./file";`')
        this.role("list")
        this.next()
        const names: ImportNode["names"] = []
        while (!this.is("}")) {
            const name = this.name("a name")
            const as = this.word("as") ? (this.role("word"), this.next(), this.name("a name")) : name
            names.push({ name, as })
            if (!this.take(",")) break
        }
        this.expect("}")
        if (!this.word("from")) this.fail("L0110", `expected \`from\` but found ${describe(this.current)}`, this.current.span)
        this.role("word")
        this.next()
        const file = this.current
        if (file.kind !== "string") this.fail("L0110", `expected a file in quotes but found ${describe(file)}`, file.span)
        this.next()
        this.semicolon()
        return { names, from: { text: file.text, span: file.span } }
    }

    private function(exported: boolean): FunctionNode {
        const start = this.current.span
        const outside = this.take("extern")
        const library = outside && this.current.kind === "string" ? this.next().text : null
        this.expect("function")
        if (this.is("*")) this.fail("L0206", "generator functions are not in Loha", this.current.span, "return an array")
        const name = this.name("a function name")
        if (this.is("<")) this.fail("L0206", "generic functions are not in Loha", this.current.span, "write one function for each type")
        const parameters = this.parameters()
        if (!this.take(":")) {
            this.fail("L0209", `function \`${name.text}\` needs a result type`, name.span, "write `: void` after the parameters if it returns nothing")
        }
        const result = this.type()
        const throws = this.throws()
        const requires: Expression[] = []
        const ensures: Expression[] = []
        while (this.word("requires") || this.word("ensures")) {
            this.role("promise")
            const list = this.next().text === "requires" ? requires : ensures
            list.push(this.expression())
        }
        const shared = { name, exported, parameters, result, throws, requires, ensures, library }
        if (outside) return { ...shared, body: null, span: join(start, this.semicolon()) }
        const body = this.block()
        return { ...shared, body, span: join(start, body.span) }
    }

    private parameters(): ParameterNode[] {
        this.role("list")
        this.expect("(")
        const parameters: ParameterNode[] = []
        while (!this.is(")")) {
            if (this.is("{") || this.is("[") || this.is("...")) {
                this.fail("L0206", "a parameter must be a single name", this.current.span, "give the parameter a name and a type")
            }
            const name = this.name("a parameter name")
            if (this.is("?")) this.fail("L0206", "optional parameters are not in Loha", this.current.span, "use a type such as `User | null`")
            if (!this.take(":")) {
                this.fail("L0209", `parameter \`${name.text}\` needs a type`, name.span, `write \`${name.text}: int\`, or the type you need`)
            }
            const mode: Mode = this.marker() ? (this.role("word"), this.next().text as Mode) : "read"
            parameters.push({ name, mode, type: this.type() })
            if (this.is("=")) this.fail("L0206", "default values are not in Loha", this.current.span, "pass the value in each call")
            if (!this.take(",")) break
        }
        this.expect(")")
        return parameters
    }

    private throws(): TypeNode | null {
        if (!this.word("throws")) return null
        this.role("word")
        this.next()
        return this.type()
    }

    /** True at `mut` or `own` when it is a marker and not a name. */
    private marker(): boolean {
        const after = this.tokens[this.at + 1]!
        return (this.word("mut") || this.word("own")) &&
            (after.kind === "name" || (after.kind === "symbol" && (after.text === "{" || after.text === "(" || after.text === "[")))
    }

    // Types

    private type(): TypeNode {
        return this.nested("type", () => this.unionType())
    }

    private unionType(): TypeNode {
        const start = this.current.span
        this.take("|")
        const members = [this.arrayType()]
        while (this.take("|")) members.push(this.arrayType())
        return members.length === 1 ? members[0]! : { kind: "union", members, span: join(start, members.at(-1)!.span) }
    }

    private arrayType(): TypeNode {
        let type = this.basicType()
        for (let row = 1; this.is("["); row++) {
            if (row + this.depth.type > limits.type) this.tooDeep("types")
            this.role("index")
            this.next()
            if (!this.is("]")) this.fail("L0110", "arrays have no fixed size in their type", this.current.span, "write `int[]`")
            type = { kind: "array", item: type, span: join(type.span, this.next().span) }
        }
        return type
    }

    private basicType(): TypeNode {
        const token = this.current
        const span = token.span
        if (this.marker()) {
            this.fail("L0110", `\`${token.text}\` can only be used on a parameter`, span, "write it straight after the `:` of a parameter")
        }
        if (token.kind === "string") {
            this.next()
            return { kind: "text", text: token.text, span }
        }
        if (this.take("null")) return { kind: "null", span }
        if (this.take("{")) {
            this.layout.roles.set(span.start, "fields")
            const fields: { name: Name; type: TypeNode }[] = []
            while (!this.is("}")) {
                const name = this.fieldName()
                if (this.is("?")) this.fail("L0206", "optional fields are not in Loha", this.current.span, `write \`${name.text}: type | null\``)
                this.expect(":")
                fields.push({ name, type: this.type() })
                if (!this.take(";") && !this.take(",")) break
            }
            return { kind: "object", fields, span: join(span, this.expect("}").span) }
        }
        if (this.is("(")) {
            const after = this.tokens[this.at + 1]!
            if (after.text === ")" || this.tokens[this.at + 2]?.text === ":") {
                const parameters = this.parameters()
                this.expect("=>")
                const result = this.type()
                const throws = this.throws()
                return { kind: "function", parameters, result, throws, span: join(span, (throws ?? result).span) }
            }
            this.next()
            const inner = this.type()
            this.expect(")")
            return inner
        }
        if (token.kind !== "name") {
            this.checkUnsupported()
            this.fail("L0110", `expected a type but found ${describe(token)}`, span)
        }
        this.next()
        const types: TypeNode[] = this.is("<") ? this.typeArguments() : []
        return { kind: "name", name: token.text, arguments: types, span: join(span, this.tokens[this.at - 1]!.span) }
    }

    private typeArguments(): TypeNode[] {
        this.role("typeOpen")
        this.expect("<")
        const types = [this.type()]
        while (this.take(",")) types.push(this.type())
        const close = this.current
        this.role("typeClose")
        // `Map<string, Map<string, int>>` ends with one `>>` token. Use half of it.
        if (this.is(">>")) this.tokens[this.at] = { ...close, text: ">", span: { ...close.span, start: close.span.start + 1, column: close.span.column + 1 } }
        else this.expect(">")
        return types
    }

    // Statements

    private block(): Block {
        return this.nested("inside", () => this.statements())
    }

    private statements(): Block {
        this.role("block")
        const start = this.expect("{").span
        const statements: Statement[] = []
        while (!this.is("}") && this.current.kind !== "end") {
            const before = this.at
            try {
                statements.push(this.statement())
            } catch (e) {
                if (!(e instanceof Stop)) throw e
                this.skipStatement(before)
            }
        }
        const end = this.expect("}").span
        return { kind: "block", unsafe: false, statements, span: join(start, end) }
    }

    private body(after: string): Block {
        if (!this.is("{")) {
            this.fail("L0112", `the code after ${after} needs braces`, this.current.span, "put it between `{` and `}`")
        }
        return this.block()
    }

    private statement(): Statement {
        const token = this.current
        this.starts("statement")
        if (token.kind === "keyword") {
            switch (token.text) {
                case "let":
                case "const":
                    return this.variable()
                case "if":
                    return this.if()
                case "while": {
                    this.next()
                    const condition = this.condition()
                    const body = this.body("`while`")
                    return { kind: "while", condition, body, span: join(token.span, body.span) }
                }
                case "for":
                    return this.for()
                case "return": {
                    this.next()
                    const value = this.is(";") || this.is("}") ? null : this.valueOrCatch()
                    return { kind: "return", value, span: join(token.span, this.semicolon(value)) }
                }
                case "throw": {
                    this.next()
                    const value = this.expression()
                    return { kind: "throw", value, span: join(token.span, this.semicolon()) }
                }
                case "switch":
                    return this.switch()
                case "unsafe":
                    this.next()
                    return { ...this.body("`unsafe`"), unsafe: true }
                case "try":
                    if (this.tokens[this.at + 1]?.text === "{") {
                        this.fail("L0206", "`try { ... }` is not in Loha", token.span, "write `try` in front of a call to pass its error on, or `catch` after it to handle it")
                    }
                    break
                case "type":
                case "import":
                case "export":
                case "extern":
                    return this.fail("L0113", `\`${token.text}\` can only be used outside functions`, token.span, "move it to the top of the file")
                case "break":
                case "continue":
                    this.next()
                    return { kind: token.text, span: join(token.span, this.semicolon()) }
                case "do": {
                    // Read the whole loop, so that its `while` does not cause a second error.
                    this.diagnostics.push(diagnostic("L0205", "`do...while` is not in Loha", token.span, "use `while (true) { ... }` with `break`"))
                    this.next()
                    const body = this.body("`do`")
                    this.expect("while")
                    this.condition()
                    this.semicolon()
                    return body
                }
                case "var":
                    return this.fail("L0202", "`var` is not in Loha", token.span, "use `let`, or `const` if it never changes")
                case "function":
                    return this.fail("L0206", "a function cannot be inside another function", token.span, "move it out, to the top of the file")
            }
        }
        if (this.is("{")) return this.block()

        const target = this.valueOrCatch()
        const operator = this.current
        if (operator.kind === "symbol" && operator.text in assignments) {
            this.next()
            const value = this.valueOrCatch()
            return { kind: "assign", target, operator: assignments[operator.text]!, value, span: join(target.span, this.semicolon(value)) }
        }
        const end = this.semicolon(target, false)
        if (target.kind !== "call" && target.kind !== "try" && target.kind !== "catch") {
            this.diagnostics.push(diagnostic("L0114", "this value is not used", target.span, "remove it, or store it in a variable"))
        }
        return { kind: "expression", value: target, span: join(target.span, end) }
    }

    private variable(): VariableNode {
        const word = this.next()
        if (this.is("{") || this.is("[")) {
            this.fail("L0206", "taking values apart is not in Loha", this.current.span, "declare one variable at a time")
        }
        const name = this.name("a variable name")
        const type = this.take(":") ? this.type() : null
        if (!this.take("=")) {
            this.fail("L0110", `\`${name.text}\` needs a value`, name.span, `write \`${word.text} ${name.text} = ...;\``)
        }
        const value = this.valueOrCatch()
        if (this.is(",")) this.fail("L0206", "declare one variable at a time", this.current.span, "use a separate statement for each variable")
        return { kind: "variable", changeable: word.text === "let", name, type, value, span: join(word.span, this.semicolon(value)) }
    }

    private if(row = 1): Statement {
        if (row > limits.inRow) this.tooDeep("`else if`", "use a `switch`, or split this into functions")
        const start = this.next().span
        const condition = this.condition()
        const then = this.body("`if`")
        let otherwise: Block | null = null
        if (this.take("else")) {
            if (this.is("if")) {
                const nested = this.if(row + 1)
                otherwise = { kind: "block", unsafe: false, statements: [nested], span: nested.span }
            } else {
                otherwise = this.body("`else`")
            }
        }
        return { kind: "if", condition, then, otherwise, span: join(start, (otherwise ?? then).span) }
    }

    private for(): Statement {
        const start = this.next().span
        const loopFix = "use `for (const i of range(0, 10)) { ... }`, or `while`"
        this.expect("(")
        if (this.is(";")) this.fail("L0205", "the three-part `for` is not in Loha", start, loopFix)
        if (!this.is("const") && !this.is("let") && !this.is("var")) {
            this.fail("L0110", `expected \`const\` but found ${describe(this.current)}`, this.current.span, loopFix)
        }
        const word = this.next()
        const name = this.name("a variable name")
        if (this.is("in")) this.fail("L0205", "`for...in` is not in Loha", this.current.span, "use `for...of`")
        if (this.is("=") || this.is(":") || this.is(",")) this.fail("L0205", "the three-part `for` is not in Loha", start, loopFix)
        if (!(this.current.kind === "name" && this.current.text === "of")) {
            this.fail("L0110", `expected \`of\` but found ${describe(this.current)}`, this.current.span)
        }
        this.role("word")
        this.next()
        if (word.text !== "const") {
            this.diagnostics.push(diagnostic("L0409", "a loop variable cannot change", word.span, `write \`const ${name.text}\``))
        }
        const list = this.expression()
        this.expect(")")
        const body = this.body("`for`")
        return { kind: "for", name, list, body, span: join(start, body.span) }
    }

    private switch(): Statement {
        const start = this.next().span
        const value = this.condition()
        this.role("switch")
        this.expect("{")
        const cases: CaseNode[] = []
        while (!this.is("}")) {
            const first = this.current.span
            const tests: Expression[] = []
            this.starts("case")
            if (this.take("default")) this.expect(":")
            else {
                do {
                    this.starts("case")
                    this.expect("case")
                    tests.push(this.expression())
                    this.expect(":")
                } while (this.is("case"))
                if (this.is("default")) this.fail("L0110", "`default` cannot share its code with a `case`", this.current.span, "remove the `case` in front of it")
            }
            const statements: Statement[] = []
            while (!this.is("case") && !this.is("default") && !this.is("}") && this.current.kind !== "end") {
                const before = this.at
                try {
                    statements.push(this.statement())
                } catch (e) {
                    if (!(e instanceof Stop)) throw e
                    this.skipStatement(before)
                }
            }
            const span = join(first, this.tokens[this.at - 1]!.span)
            cases.push({ tests, body: { kind: "block", unsafe: false, statements, span }, span })
        }
        return { kind: "switch", value, cases, span: join(start, this.next().span) }
    }

    private condition(): Expression {
        this.expect("(")
        const condition = this.valueOrCatch(false)
        if (this.is("=")) this.fail("L0110", "`=` changes a variable and cannot be a condition", this.current.span, "use `===` to compare")
        this.expect(")")
        return condition
    }

    // Expressions

    /**
     * A value that may be followed by `catch`. A `catch` with a block is only
     * for whole statements, so that no code runs in the middle of a call.
     */
    private valueOrCatch(blocks = true): Expression {
        const value = this.expression()
        if (!this.is("catch")) return value
        this.next()
        const after = (n: number) => this.tokens[Math.min(this.at + n, this.tokens.length - 1)]!
        if (this.is("{")) this.fail("L0110", "`catch` needs a name for the error", this.current.span, "write `catch (error) { ... }`")
        if (this.is("(") && after(1).kind === "name" && after(2).text === ")" && after(3).text === "{") {
            if (!blocks) this.fail("L0110", "`catch` with a block cannot be inside another expression", this.current.span, "store the result in a variable first, or write `catch value`")
            this.next()
            const name = this.name("a name")
            this.next()
            const body = this.block()
            return { kind: "catch", value, other: { name, body }, span: join(value.span, body.span) }
        }
        const other = this.expression()
        return { kind: "catch", value, other, span: join(value.span, other.span) }
    }

    private expression(minimum = 1): Expression {
        return this.nested("inside", () => this.operators(minimum))
    }

    private operators(minimum: number): Expression {
        let left = this.unary()
        for (let row = 1; ; row++) {
            if (row > limits.inRow) this.tooDeep("operators")
            const token = this.current
            const level = token.kind === "symbol" ? precedence[token.text] : undefined
            if (level === undefined || level < minimum) break
            if (token.text === "==" || token.text === "!=") {
                this.diagnostics.push(diagnostic("L0203", `\`${token.text}\` is not in Loha`, token.span, `use \`${token.text}=\``))
            }
            if (token.text === ">>>") this.checkUnsupported()
            this.next()
            const operator = (token.text === "==" ? "===" : token.text === "!=" ? "!==" : token.text) as BinaryOperator
            const right = this.operators(level + 1)
            left = { kind: "binary", operator, left, right, span: join(left.span, right.span) }
        }
        for (const text of ["=>", "?", "??", "**"]) if (this.is(text)) this.checkUnsupported()
        if (this.current.text === "as" && this.current.kind === "name") {
            this.fail("L0206", "`as` is not in Loha", this.current.span, "convert with a call, such as `int(value)`")
        }
        return left
    }

    private unary(): Expression {
        const token = this.current
        if (token.kind === "symbol" && (token.text === "-" || token.text === "!" || token.text === "~")) {
            this.role("prefix")
            this.next()
            const value = this.nested("inside", () => this.unary())
            return { kind: "unary", operator: token.text, value, span: join(token.span, value.span) }
        }
        // `own[0]` reads an item of a variable named `own`.
        if (this.marker() && this.tokens[this.at + 1]!.text !== "[") {
            this.role("word")
            this.next()
            const value = this.postfix()
            return { kind: "mark", mode: token.text as "mut" | "own", value, span: join(token.span, value.span) }
        }
        if (this.take("try")) {
            const value = this.postfix()
            return { kind: "try", value, span: join(token.span, value.span) }
        }
        if (this.is("+")) this.fail("L0206", "`+` before a value is not in Loha", token.span, "remove the `+`")
        this.checkStep()
        return this.postfix()
    }

    private postfix(): Expression {
        let value = this.primary()
        for (let row = 1; ; row++) {
            if (row > limits.inRow) this.tooDeep("calls and positions")
            if (this.is("(")) {
                this.role("list")
                this.next()
                const list: Expression[] = []
                while (!this.is(")")) {
                    if (this.is("...")) this.fail("L0206", "`...` is not in Loha", this.current.span, "pass each value")
                    list.push(this.valueOrCatch(false))
                    if (!this.take(",")) break
                }
                value = { kind: "call", callee: value, arguments: list, span: join(value.span, this.expect(")").span) }
            } else if (this.is(".")) {
                if (value.kind === "name" && value.name === "console") {
                    this.fail("L0208", "there is no `console` in Loha", value.span, "use `print(...)`")
                }
                this.next()
                // After a dot any word is a name, as in TypeScript.
                const name = this.fieldName()
                value = { kind: "member", object: value, name, span: join(value.span, name.span) }
            } else if (this.is("[")) {
                this.role("index")
                this.next()
                const index = this.expression()
                value = { kind: "index", list: value, index, span: join(value.span, this.expect("]").span) }
            } else if (this.is("?.")) {
                this.checkUnsupported()
            } else {
                this.checkStep()
                return value
            }
        }
    }

    private primary(): Expression {
        const token = this.current
        const span = token.span
        switch (token.kind) {
            case "int":
                this.next()
                return { kind: "int", value: BigInt(token.text), span }
            case "float":
                this.next()
                return { kind: "float", value: Number(token.text), span }
            case "string":
                this.next()
                return { kind: "string", value: token.text, span }
            case "templateStart":
                return this.template()
            case "name":
                this.next()
                return { kind: "name", name: token.text, span }
        }
        if (token.text === "true" || token.text === "false") {
            this.next()
            return { kind: "boolean", value: token.text === "true", span }
        }
        if (this.take("null")) return { kind: "null", span }
        if (this.take("[")) {
            this.layout.roles.set(span.start, "list")
            const items: Expression[] = []
            while (!this.is("]")) {
                if (this.is("...")) this.fail("L0206", "`...` is not in Loha", this.current.span, "add the items one at a time with `push`")
                items.push(this.expression())
                if (!this.take(",")) break
            }
            return { kind: "array", items, span: join(span, this.expect("]").span) }
        }
        if (this.take("{")) return this.object(span)
        if (this.take("new")) {
            if (!this.word("Map")) this.fail("L0206", "`new` is only for `new Map()`", span, "write the object directly, as in `{ name: \"Sam\" }`")
            this.next()
            const types = this.is("<") ? this.typeArguments() : []
            this.role("list")
            this.expect("(")
            if (!this.is(")")) this.fail("L0206", "a new `Map` starts empty", this.current.span, "add the values with `set`")
            return { kind: "newMap", types, span: join(span, this.next().span) }
        }
        if (this.is("(") && this.isArrow()) {
            this.fail("L0206", "arrow functions are not in Loha", span, "write a named function and pass its name")
        }
        if (this.take("(")) {
            if (this.is(")")) this.fail("L0110", "expected a value but found `)`", this.current.span)
            const value = this.valueOrCatch(false)
            const end = this.expect(")").span
            return { ...value, span: join(span, end) }
        }
        if (token.text === "function") {
            this.fail("L0206", "a function cannot be written inside an expression", span, "write a named function and pass its name")
        }
        this.checkUnsupported()
        return this.fail("L0110", `expected a value but found ${describe(token)}`, span)
    }

    /** At `(`: whether the matching `)` is followed by `=>`. */
    private isArrow(): boolean {
        let depth = 0
        for (let i = this.at; i < this.tokens.length; i++) {
            const token = this.tokens[i]!
            if (token.kind !== "symbol") continue
            if (token.text === "(") depth++
            if (token.text === ")" && --depth === 0) return this.tokens[i + 1]?.text === "=>"
        }
        return false
    }

    private object(start: Span): Expression {
        this.layout.roles.set(start.start, "list")
        const fields: { name: Name; value: Expression }[] = []
        while (!this.is("}")) {
            if (this.is("...")) this.fail("L0206", "`...` is not in Loha", this.current.span, "write each field, or use `.clone()` and change the copy")
            if (this.is("[")) this.fail("L0206", "field names are fixed", this.current.span, "use a `Map`")
            const name = this.fieldName()
            if (this.is("(")) this.fail("L0206", "objects hold data, not functions", this.current.span, "write a function outside the object")
            const value: Expression = this.take(":") ? this.expression() : { kind: "name", name: name.text, span: name.span }
            fields.push({ name, value })
            if (!this.take(",")) break
        }
        return { kind: "object", fields, span: join(start, this.expect("}").span) }
    }

    private template(): Expression {
        const start = this.next().span
        const parts: (string | Expression)[] = []
        while (true) {
            const token = this.current
            if (token.kind === "templateText") {
                this.next()
                parts.push(token.text)
            } else if (token.kind === "holeStart") {
                this.next()
                parts.push(this.valueOrCatch(false))
                if (this.current.kind !== "holeEnd") {
                    this.fail("L0110", `expected \`}\` but found ${describe(this.current)}`, this.current.span)
                }
                this.next()
            } else if (token.kind === "templateEnd") {
                this.next()
                return { kind: "template", parts, span: join(start, token.span) }
            } else {
                // The lexer has already reported the missing backtick.
                throw new Stop()
            }
        }
    }

    // Helpers

    private role(role: Role): void {
        this.layout.roles.set(this.current.span.start, role)
    }

    private starts(what: "statement" | "case" | "declaration"): void {
        this.layout.starts.set(this.current.span.start, what)
    }

    /** Reads something that can contain more of itself, up to a limit. */
    private nested<T>(what: "inside" | "type", read: () => T): T {
        if (this.depth[what] >= limits[what]) this.tooDeep(what === "type" ? "types" : "blocks and values")
        this.depth[what]++
        try {
            return read()
        } finally {
            this.depth[what]--
        }
    }

    private tooDeep(what: string, fix = "split this into smaller parts"): never {
        return this.fail("L0115", `there are too many ${what} here`, this.current.span, fix)
    }

    private get current(): Token {
        return this.tokens[this.at]!
    }

    private next(): Token {
        const token = this.current
        if (token.kind !== "end") this.at++
        return token
    }

    /** True for a symbol or keyword. Text and names never match, whatever they contain. */
    private is(text: string): boolean {
        return this.current.text === text && (this.current.kind === "symbol" || this.current.kind === "keyword")
    }

    /** True for a word that has a meaning only in some places, such as `throws`. */
    private word(text: string): boolean {
        return this.current.kind === "name" && this.current.text === text
    }

    private take(text: string): boolean {
        if (!this.is(text)) return false
        this.next()
        return true
    }

    private expect(text: string): Token {
        if (!this.is(text)) {
            this.checkStep()
            this.checkUnsupported()
            this.fail("L0110", `expected \`${text}\` but found ${describe(this.current)}`, this.current.span)
        }
        return this.next()
    }

    private name(what: string): Name {
        const token = this.current
        if (token.kind !== "name") {
            const fix = token.kind === "keyword" ? `\`${token.text}\` is a word with its own meaning, so choose another name` : null
            this.fail("L0110", `expected ${what} but found ${describe(token)}`, token.span, fix)
        }
        this.next()
        return { text: token.text, span: token.span }
    }

    /** Any word can be a field, as in TypeScript. */
    private fieldName(): Name {
        if (this.current.kind !== "keyword") return this.name("a field name")
        const { text, span } = this.next()
        return { text, span }
    }

    /** The semicolon after `catch (error) { ... }` is optional, as it is after other blocks. */
    private semicolon(value: Expression | null = null, usual = true): Span {
        const block = value?.kind === "catch" && "body" in value.other
        if (block && !usual && this.is(";")) this.role("extra")
        if (this.is(";")) return this.next().span
        if (block) {
            if (usual) this.layout.roles.set(this.tokens[this.at - 1]!.span.start, "unfinished")
            return value.span
        }
        this.checkStep()
        const last = this.tokens[this.at - 1]!.span
        const token = this.current
        // On the same line the problem is usually the next word, not a forgotten semicolon.
        if (token.span.line === last.line && !this.is("}") && token.kind !== "end") {
            this.checkUnsupported()
            this.fail("L0110", `expected \`;\` but found ${describe(token)}`, token.span)
        }
        this.diagnostics.push(diagnostic("L0111", "a semicolon is missing", last, "add `;` at the end of this line"))
        return last
    }

    private checkStep(): void {
        if (this.is("++") || this.is("--")) {
            const sign = this.current.text[0]
            this.fail("L0204", `\`${this.current.text}\` is not in Loha`, this.current.span, `write \`name ${sign}= 1;\` as its own statement`)
        }
    }

    /** Gives the specific error when the current token is known but cannot be used. */
    private checkUnsupported(): void {
        const { kind, text, span } = this.current
        if (kind !== "keyword" && kind !== "symbol") return
        if (text === "undefined") this.fail("L0207", "`undefined` is not in Loha", span, "use a starting value")
        if (Object.hasOwn(leftOut, text)) this.fail("L0206", `\`${text}\` is not in Loha`, span, leftOut[text]!)
    }

    private fail(code: Diagnostic["code"], message: string, span: Span, fix: string | null = null): never {
        this.diagnostics.push(diagnostic(code, message, span, fix))
        throw new Stop()
    }

    private skipStatement(from: number): void {
        let depth = 0
        while (this.current.kind !== "end") {
            if (this.is("}") && depth === 0) break
            const token = this.next()
            if (token.kind !== "symbol") continue
            if (token.text === "{") depth++
            // The end of a skipped block also ends the statement, unless it goes on with one of these.
            if (token.text === "}" && --depth === 0 && !["else", "catch", "finally", ")", ","].includes(this.current.text)) {
                this.take(";")
                break
            }
            if (token.text === ";" && depth === 0 && !this.insideParentheses(from)) break
        }
    }

    /** `for (a; b; c)` contains semicolons that do not end the statement. */
    private insideParentheses(from: number): boolean {
        let open = 0
        for (let i = from; i < this.at; i++) {
            const token = this.tokens[i]!
            if (token.kind !== "symbol") continue
            if (token.text === "(") open++
            if (token.text === ")") open--
        }
        return open > 0 && this.tokens[from]!.text === "for"
    }

    private skipDeclaration(from: number): void {
        if (this.at === from) this.next()
        let depth = 0
        for (let i = from; i < this.at; i++) {
            const token = this.tokens[i]!
            if (token.kind === "symbol" && token.text === "{") depth++
            if (token.kind === "symbol" && token.text === "}") depth--
        }
        while (this.current.kind !== "end") {
            if (depth <= 0 && ["function", "const", "type", "import", "export", "extern"].some((w) => this.is(w))) return
            if (this.is("{")) depth++
            if (this.is("}")) depth--
            this.next()
        }
    }
}

function describe(token: Token): string {
    if (token.kind === "end") return "the end of the file"
    if (token.kind === "string" || token.kind === "templateStart" || token.kind === "templateText") return "text"
    return `\`${token.text}\``
}
