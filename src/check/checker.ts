/**
 * Checks names and types, and builds the middle format in the same pass.
 * What happens to each object is decided here too: every place is wrapped in
 * a `use`. Whether those uses fit together is checked in ownership.ts.
 */
import type { Diagnostic } from "../diagnostics/diagnostic"
import type { Span } from "../diagnostics/span"
import {
    isPlace, reachesEnd, rootOf,
    type IrExpression, type IrExtern, type IrFunction, type IrLiteral, type IrPlace, type IrProgram, type IrPromise, type IrStatement,
    type Label, type Local, type Storage,
} from "../ir/ir"
import {
    arrayOf, BOOLEAN, FLOAT, INT, NULL, STRING, UNKNOWN, VOID,
    intRange, isFree, isNumber, isPlain, kindOf, kindsOf, namedTypes, notCloneable, nullable, sameType, typeKey, typeName,
    type FunctionType, type ObjectType, type Type, type UnionType,
} from "../ir/types"
import type { Block, Expression, Mode, Name, Statement, VariableNode } from "../syntax/ast"
import { functions as builtInFunctions, math, methodsOf, type Signature } from "./builtins"
import { evaluate } from "./constant"
import { Names, reserved, type ConstantEntry, type Entry, type FileNames, type FunctionEntry, type Module, type Report } from "./names"
import { closest } from "./suggest"

export function check(modules: Module[]): { ir: IrProgram; diagnostics: Diagnostic[] } {
    const names = new Names(modules)
    const checker = new Checker(names)
    return { ir: checker.program(), diagnostics: names.diagnostics }
}

interface Variable {
    local: Local
    kind: "let" | "const" | "parameter" | "mut" | "own" | "loop"
}

/** What an earlier check has proved about a place. */
interface Fact {
    notNull: boolean
    /** The union members that are still possible. */
    members: ObjectType[] | null
}
type Facts = Map<string, Fact>

const changingMethods = new Set(["push", "pop", "insert", "remove", "append", "clear", "reverse", "set", "delete", "take"])

const arrayHints: Record<string, string> = {
    forEach: "use `for (const item of list) { ... }`",
    map: "use a `for` loop and `push` each result into a new array",
    filter: "use a `for` loop and `push` the items to keep into a new array",
    reduce: "use a `for` loop and a `let` total",
    find: "use a `for` loop with `return` or `break`",
    some: "use a `for` loop with `return` or `break`",
    every: "use a `for` loop with `return` or `break`",
    sort: "write `sort(mut list)`, or `sort(mut list, byAge)` with your own order",
    concat: "use `.clone()` and then `append`",
    splice: "use `insert` and `remove`",
    shift: "use `remove(0)`",
    unshift: "use `insert(0, item)`",
}

class Checker {
    private readonly report: Report
    private file: FileNames
    private scopes: Map<string, Variable>[] = []
    private facts: Facts = new Map()
    private result: Type = VOID
    private throws: Type | null = null
    private labels: Label[] = []
    private unsafe = 0
    private nextId = 1
    private numbers = new Set<bigint>()
    private usesUnsafe = false
    /** What is certain after `a && b` or `a || b`, for each answer. */
    private readonly outcomes = new WeakMap<IrExpression, { yes: Facts; no: Facts }>()
    /** What is certain at each `break` out of a `switch`. */
    private readonly breaks = new Map<Label, Facts[]>()

    constructor(private readonly names: Names) {
        this.report = names.report
        this.file = names.files[0]!
    }

    program(): IrProgram {
        const program: IrProgram = { constants: [], functions: [], externs: [], tests: [], usesUnsafe: false }
        for (const file of this.names.files) {
            for (const entry of file.names.values()) if (entry.kind === "constant" && entry.file === file) this.constant(entry)
            this.file = file
            for (const entry of file.names.values()) {
                if (entry.file !== file) continue
                if (entry.kind === "constant" && entry.value !== null) program.constants.push({ id: entry.id, value: entry.value })
                if (entry.kind === "function") {
                    if (entry.node.body === null) {
                        const made = this.extern(entry)
                        const other = program.externs.find((x) => x.name === made.name)
                        const shape = (x: IrExtern) => [...x.parameters, x.result].map(typeKey).join()
                        if (other === undefined) program.externs.push(made)
                        else if (shape(other) !== shape(made)) {
                            this.report("L0802", `another file declares \`${made.name}\` with different types`, entry.span, "declare it once, with `export`, and import it")
                        } else other.library ??= made.library
                    }
                    else program.functions.push(this.function(entry))
                }
            }
            for (const test of file.module.program.tests) {
                this.enter(VOID, null)
                program.tests.push({ name: test.name, body: this.block(test.body) })
            }
        }
        const start = this.names.files[0]!
        const main = start.names.get("main")
        const place: Span = { file: start.module.path, start: 0, end: 1, line: 1, column: 1 }
        if (main?.kind !== "function") {
            // A file that others use, or that only has tests, is fine to check on its own. See `compile`.
            const useful = program.tests.length > 0 || [start.module.program.functions, start.module.program.constants, start.module.program.types].flat().some((d) => d.exported)
            if (!useful) this.report("L0412", "this program has no `main` function", place, "add `function main(): void { ... }`")
        } else if (main.type.parameters.length > 0 || main.type.result.kind !== "void" || main.type.throws !== null) {
            this.report("L0412", "`main` takes nothing, returns nothing and handles its own errors", main.span, "write `function main(): void`")
        }
        program.usesUnsafe = this.usesUnsafe
        return program
    }

    // Declarations

    private enter(result: Type, throws: Type | null): void {
        this.scopes = []
        this.facts = new Map()
        this.result = result
        this.throws = throws
        this.labels = []
        this.unsafe = 0
        this.numbers = new Set()
    }

    /** Constants are worked out when they are first needed, so their order does not matter. */
    private constant(entry: ConstantEntry): void {
        if (entry.state === "done") return
        if (entry.state === "working") {
            this.report("L0415", `\`${entry.node.name.text}\` depends on itself`, entry.span)
            entry.state = "done"
            return
        }
        entry.state = "working"
        const saved = { file: this.file, scopes: this.scopes, facts: this.facts, numbers: this.numbers }
        this.file = entry.file
        this.scopes = []
        const { node } = entry
        const type = node.type === null ? null : this.names.resolve(node.type, this.file, "a constant")
        const raw = this.expression(node.value, type)
        const value = type === null ? this.settle(raw) : this.owned(raw, type)
        const known = value.type.kind === "unknown" ? null : evaluate(value, (id) => this.constantValue(id))
        if (known === "not constant") {
            this.report("L0415", `\`${node.name.text}\` must have a value that is known while compiling`, value.span, "use plain values and other constants, or move this into a function")
        } else if (known === "does not fit") {
            this.report("L0410", `the value of \`${node.name.text}\` does not fit in \`${typeName(value.type)}\``, value.span)
        }
        Object.assign(this, saved)
        entry.type = value.type
        if (known !== null && typeof known !== "string") entry.value = known
        entry.state = "done"
    }

    private constantValue(id: string): IrLiteral | null {
        for (const f of this.names.files) for (const e of f.names.values()) if (e.kind === "constant" && e.id === id) return e.value
        return null
    }

    private function(entry: FunctionEntry): IrFunction {
        const { node, type } = entry
        this.enter(type.result, type.throws)
        this.scopes.push(new Map())
        const parameters = node.parameters.map((p, i) => {
            const t = type.parameters[i]!.type
            if (p.mode === "own" && isFree(t) && t.kind !== "unknown") {
                this.report("L0307", `\`own\` has no use on \`${typeName(t)}\`, which can be reused freely`, p.name.span, "remove `own`")
            }
            const storage: Storage = p.mode === "mut" ? "loan" : p.mode === "read" && (!isFree(t) || t.kind === "string") ? "view" : "owner"
            const kind = p.mode === "read" ? "parameter" : p.mode
            return { local: this.declare(p.name, t, kind, storage), mode: p.mode }
        })
        const throws = this.throws
        this.throws = null
        const requires = node.requires.map((e) => this.promise(e))
        let resultLocal: Local | null = null
        this.scopes.push(new Map())
        if (node.ensures.length > 0) {
            if (type.result.kind !== "void") {
                const span = node.result.span
                resultLocal = this.declare({ text: "result", span }, type.result, "const", "owner")
            }
        }
        const given = new Set(node.parameters.filter((p) => p.mode === "own").map((p) => p.name.text))
        for (const e of node.ensures) {
            walk(e, (n) => {
                if (n.kind === "name" && given.has(n.name)) {
                    this.report("L0403", `\`${n.name}\` was given away, so \`ensures\` cannot use it`, n.span)
                }
            })
        }
        const ensures = node.ensures.map((e) => this.promise(e))
        this.scopes.pop()
        this.throws = throws
        this.facts = new Map()
        const body = this.block(node.body!)
        if (type.result.kind !== "void" && type.result.kind !== "unknown" && reachesEnd(body)) {
            this.report("L0408", `\`${node.name.text}\` can end without returning \`${typeName(type.result)}\``, node.name.span, "add a `return` at the end")
        }
        return {
            id: entry.id, name: node.name.text, parameters, result: type.result, throws: type.throws,
            requires, ensures, resultLocal, body, numbers: [...this.numbers], span: node.name.span,
        }
    }

    private promise(e: Expression): IrPromise {
        walk(e, (n) => {
            if (n.kind === "mark" || (n.kind === "call" && n.callee.kind === "member" && changingMethods.has(n.callee.name.text))) {
                this.report("L0403", "a promise can only look at values, not change them", n.span)
            }
        })
        return { condition: this.condition(e), text: this.text(e.span) }
    }

    private extern(entry: FunctionEntry): IrExtern {
        const { node, type } = entry
        node.parameters.forEach((p, i) => {
            const t = type.parameters[i]!.type
            if (p.mode !== "read") this.report("L0802", `\`${p.mode}\` has no meaning in C`, p.name.span, "use a `Pointer`")
            else if (t.kind === "function") {
                if (!isCallback(t)) this.report("L0802", "C can only call a function that takes and returns numbers, `boolean` or `Pointer`", p.type.span)
            } else if (!fitsC(t)) this.report("L0802", `C cannot take \`${typeName(t)}\``, p.type.span, "use numbers, `boolean` or `Pointer`")
        })
        if (type.result.kind !== "void" && !fitsC(type.result)) this.report("L0802", `C cannot return \`${typeName(type.result)}\``, node.result.span, "use a number, `boolean` or `Pointer`")
        if (type.throws !== null || node.requires.length + node.ensures.length > 0) this.report("L0802", "an `extern` function has only parameters and a result", node.name.span)
        this.usesUnsafe = true
        return { name: node.name.text, library: node.library, parameters: type.parameters.map((p) => p.type), result: type.result }
    }

    // Statements

    private block(block: Block): IrStatement[] {
        this.scopes.push(new Map())
        const body = block.statements.flatMap((s) => this.statement(s) ?? [])
        this.scopes.pop()
        return body
    }

    /** Returns null when an error leaves nothing useful to build. */
    private statement(s: Statement): IrStatement | null {
        switch (s.kind) {
            case "variable":
                return this.variable(s)
            case "assign":
                return this.assign(s)
            case "expression": {
                if (s.value.kind === "call" && s.value.callee.kind === "name" && s.value.callee.name === "assert" && this.lookUp("assert") === null) return this.assert(s.value)
                const value = s.value.kind === "catch" ? this.catch(s.value, null, false) : this.settle(this.expression(s.value))
                return { kind: "do", value: isPlace(value) ? this.use(value, "view") : value }
            }
            case "block": {
                if (s.unsafe) {
                    this.unsafe++
                    this.usesUnsafe = true
                }
                const body = this.block(s)
                if (s.unsafe) this.unsafe--
                return { kind: "block", body, unsafe: s.unsafe }
            }
            case "if":
                return this.if(s)
            case "while": {
                this.forgetChanged(s)
                const before = new Map(this.facts)
                const condition = this.condition(s.condition)
                this.learn(condition, true)
                const label: Label = { id: this.nextId++, loop: true, broken: false }
                const body = this.loop(s.body, label)
                this.facts = before
                if (!label.broken) this.learn(condition, false)
                return { kind: "while", condition, body, label }
            }
            case "for":
                return this.for(s)
            case "switch":
                return this.switch(s)
            case "return":
                return this.return(s)
            case "throw": {
                const value = this.settle(this.expression(s.value, this.throws))
                if (value.type.kind === "unknown") return null
                if (this.throws === null) {
                    this.report("L0702", "this function does not say that it can fail", s.span, "add `throws` and the error type after the result type")
                    return null
                }
                return { kind: "throw", value: this.owned(value, this.throws) }
            }
            case "break":
            case "continue": {
                const label = this.labels.findLast((l) => s.kind === "break" || l.loop)
                if (label === undefined) {
                    this.report("L0411", `\`${s.kind}\` is not inside a loop`, s.span)
                    return null
                }
                if (s.kind === "break") {
                    label.broken = true
                    this.breaks.get(label)?.push(new Map(this.facts))
                }
                return { kind: s.kind, label }
            }
        }
    }

    private variable(s: VariableNode): IrStatement {
        const type = s.type === null ? null : this.names.resolve(s.type, this.file, "a variable")
        let raw = this.expression(s.value, type)
        const exact = raw.type
        if (type === null) raw = widened(raw)
        const wanted = type ?? raw.type
        if (wanted.kind === "void") {
            this.report("L0403", "this call returns nothing, so there is no value to store", raw.span)
        } else if (wanted.kind === "null") {
            this.report("L0421", `the type of \`${s.name.text}\` is not clear`, s.name.span, `write \`${s.changeable ? "let" : "const"} ${s.name.text}: User | null = null;\` with the type you need`)
        }
        const known = wanted.kind === "void" || wanted.kind === "null" ? UNKNOWN : wanted
        let value: IrExpression
        let storage: Storage = "owner"
        if (this.isLook(raw, known)) {
            value = this.viewed(raw, known)
            storage = "view"
        } else {
            value = this.owned(raw, known)
        }
        const local = this.declare(s.name, known, s.changeable ? "let" : "const", storage)
        this.remember(String(local.id), known, exact)
        return { kind: "let", local, value }
    }

    /** Reading part of an object, or something borrowed, looks at it instead of taking it. */
    private isLook(raw: IrExpression, type: Type): boolean {
        return isPlace(raw) && !isFree(type) && rootOf(raw) !== null && !this.canMove(raw, false)
    }

    private assign(s: Statement & { kind: "assign" }): IrStatement | null {
        const place = this.target(s.target)
        if (place === null) {
            this.expression(s.value)
            return null
        }
        const type = place.type
        if (place.kind === "local" && place.local.storage === "view") {
            // `node = node.next` makes a view look at something else.
            const variable = this.variableOf(place.local)
            if (variable?.kind === "let" && s.operator === null) {
                const raw = this.expression(s.value, type)
                if (!isFree(type) && raw.kind !== "null" && raw.type.kind !== "unknown" && (!isPlace(raw) || rootOf(raw) === null)) {
                    this.report("L0308", `\`${place.local.name}\` only looks at objects that belong elsewhere, so it cannot keep a new one`, raw.span, "store the new object in its own variable first", [{ span: place.local.span, label: "declared here" }])
                    return null
                }
                const value = this.viewed(raw, type)
                this.forget(place)
                this.remember(String(place.local.id), type, raw.type)
                return { kind: "set", place, value, span: s.span }
            }
        }
        this.mustChange(place, s.target.span)
        if (s.operator === null) {
            const raw = this.expression(s.value, type)
            const value = this.owned(raw, type)
            this.forget(place)
            const key = keyOf(place)
            if (key !== null) this.remember(key, type, raw.type)
            return { kind: "set", place, value, span: s.span }
        }
        const value = this.binary({ kind: "binary", operator: s.operator, left: s.target, right: s.value, span: s.span })
        if (value.kind !== "binary") return null
        // After a check for null, the change happens to the value inside.
        const inside = value.left.kind === "use" ? value.left.place : place
        return value.type.kind === "string"
            ? { kind: "append", place: inside, value: value.right, shares: false, span: s.span }
            : { kind: "update", place: inside, operator: s.operator, value: value.right, span: s.span }
    }

    /** Something that can be assigned to. A narrowed place counts as its full type. */
    private target(e: Expression): IrPlace | null {
        if (e.kind !== "name" && e.kind !== "member" && e.kind !== "index") {
            this.report("L0110", "only a variable, a field or an item can be changed", e.span)
            return null
        }
        if (e.kind === "name") {
            const entry = this.lookUp(e.name) === null ? this.file.names.get(e.name) : undefined
            if (entry?.kind === "constant") {
                this.report("L0409", `\`${e.name}\` is a \`const\` and cannot change`, e.span, "use a `let` inside a function", [{ span: entry.span, label: "declared here" }])
                return null
            }
        }
        let place = this.expression(e)
        while (place.kind === "open" || place.kind === "member") place = place.of
        if (place.type.kind === "unknown") return null
        if (place.kind === "index" && place.of.type.kind === "string") {
            this.report("L0409", "a `string` never changes", e.span, "build a new text, or change the array from `.bytes()`")
            return null
        }
        if (e.kind === "member" && (place.kind === "tag" || (place.kind === "field" && place.name === "kind" && place.of.type.kind === "object" && kindOf(place.of.type) !== ""))) {
            this.report("L0409", "the `kind` of an object cannot change", e.span, "assign a whole new object")
            return null
        }
        if (!isPlace(place)) {
            this.report("L0110", "only a variable, a field or an item can be changed", e.span)
            return null
        }
        return place
    }

    /** Reports an error unless the program may change what is in this place. */
    private mustChange(place: IrExpression, span: Span): boolean {
        const root = rootOf(place)
        if (root === null) {
            this.report("L0409", "this value has no name, so the change would be lost", span, "store it in a `let` first")
            return false
        }
        if (root.kind === "constant") {
            this.report("L0409", `\`${this.text(root.span)}\` is a \`const\` and cannot change`, span)
            return false
        }
        for (let at: IrExpression = place; isPlace(at) && at !== root; at = (at as { of: IrExpression }).of) {
            if (at.kind === "lookup") {
                this.report("L0304", "a value inside a `Map` cannot be changed in place", span, "take it out with `take`, change it, and put it back with `set`")
                return false
            }
        }
        const { local } = root
        const variable = this.variableOf(local)
        const whole = place === root
        const related = [{ span: local.span, label: "declared here" }]
        const typed = `${local.name}: mut ${typeName(local.type)}`
        const problem: [Diagnostic["code"], string, string] | null =
            variable === null ? null
            : variable.kind === "const" && local.storage === "owner" ? ["L0409", "is a `const` and cannot change", `declare it with \`let ${local.name}\``]
            : variable.kind === "parameter" && isFree(local.type) ? ["L0409", "is a parameter and cannot change", `copy it first, as in \`let copy = ${local.name};\``]
            : variable.kind === "parameter" ? ["L0304", "is only lent to this function for reading", `write \`${typed}\` to let the function change it`]
            : variable.kind === "loop" ? ["L0409", "is a loop variable and cannot change", isFree(local.type) ? `copy it first, as in \`let copy = ${local.name};\`` : "go through positions with `range(0, list.length)` and change `list[i]`"]
            : local.storage === "view" ? ["L0304", "only looks at an object that belongs elsewhere", whole ? "declare it with `let`" : "change the original, or use `.clone()` to get your own copy"]
            : null
        if (problem === null) return true
        this.report(problem[0], `\`${local.name}\` ${problem[1]}`, span, problem[2], related)
        return false
    }

    private if(s: Statement & { kind: "if" }): IrStatement {
        const condition = this.condition(s.condition)
        const before = new Map(this.facts)
        this.learn(condition, true)
        const then = this.block(s.then)
        const afterThen = this.facts
        this.facts = before
        this.learn(condition, false)
        const otherwise = s.otherwise === null ? [] : this.block(s.otherwise)
        this.facts = !reachesEnd(then) ? this.facts : !reachesEnd(otherwise) ? afterThen : both(afterThen, this.facts)
        return { kind: "if", condition, then, otherwise }
    }

    private for(s: Statement & { kind: "for" }): IrStatement | null {
        const label: Label = { id: this.nextId++, loop: true, broken: false }
        const isRange = s.list.kind === "call" && s.list.callee.kind === "name" && s.list.callee.name === "range"
        let list: IrExpression | null = null
        let from = this.invalid(s.list.span)
        let to = from
        let type: Type = UNKNOWN
        if (isRange && s.list.kind === "call") {
            type = INT
            const values = s.list.arguments
            if (values.length === 2) {
                from = this.owned(this.expression(values[0]!, INT), INT)
                to = this.owned(this.expression(values[1]!, INT), INT)
            } else {
                this.report("L0407", `\`range\` takes 2 values but got ${values.length}`, s.list.span, "write `range(0, 10)` for 0 to 9")
            }
        } else {
            list = this.expression(s.list)
            if (list.type.kind === "array") {
                type = list.type.item
                list = this.viewed(list, list.type)
            } else if (list.type.kind !== "unknown") {
                const fix = list.type.kind === "map" ? "go through `.keys()`" : list.type.kind === "string" ? "go through `.characters()` or `.bytes()`" : isNumber(list.type) ? "use `range(0, 10)`" : null
                if (list.type.kind === "nullable") this.mightBeNull(list)
                else this.report("L0403", `\`for\` cannot go through \`${typeName(list.type)}\``, list.span, fix)
                list = this.invalid(list.span)
            }
        }
        this.forgetChanged(s.body)
        const before = new Map(this.facts)
        this.scopes.push(new Map())
        const local = this.declare(s.name, type, "loop", isPlain(type) ? "owner" : "view")
        const body = this.loop(s.body, label)
        this.scopes.pop()
        this.facts = before
        return list === null ? { kind: "range", local, from, to, body, label } : { kind: "each", local, list, body, label }
    }

    private loop(body: Block, label: Label): IrStatement[] {
        this.labels.push(label)
        const result = this.block(body)
        this.labels.pop()
        return result
    }

    private switch(s: Statement & { kind: "switch" }): IrStatement | null {
        const value = this.settle(this.expression(s.value))
        const type = value.type
        if (!["choice", "int", "string", "unknown"].includes(type.kind)) {
            if (type.kind === "union") this.report("L0403", `\`switch\` needs the \`kind\` of \`${typeName(type)}\``, value.span, `write \`switch (${this.text(value.span)}.kind)\``)
            else if (type.kind === "nullable") this.mightBeNull(value)
            else this.report("L0403", `\`switch\` does not work on \`${typeName(type)}\``, value.span, "use `if`")
            return null
        }
        const key = value.kind === "tag" ? keyOf(value.of) : null
        const union = value.kind === "tag" ? (value.of.type as UnionType) : null
        const possible = key === null || union === null ? null : (this.facts.get(key)?.members ?? union.members)
        const texts = possible?.map(kindOf) ?? (type.kind === "choice" ? type.texts : null)

        const label: Label = { id: this.nextId++, loop: false, broken: false }
        const start = this.facts
        const ends: Facts[] = []
        this.breaks.set(label, ends)
        const seen = new Set<string>()
        const cases: { tests: IrLiteral[]; body: IrStatement[] }[] = []
        let otherwise: IrStatement[] | null = null
        s.cases.forEach((c, i) => {
            const tests: IrLiteral[] = []
            for (const t of c.tests) {
                const test = this.owned(this.expression(t, type), type)
                if (test.kind === "invalid" || test.type.kind === "unknown") continue
                if (test.kind !== "int" && test.kind !== "string") {
                    this.report("L0403", "a `case` must be a plain value", t.span, "use `if` for anything else")
                    continue
                }
                if (seen.has(String(test.value))) this.report("L0423", "this case is already handled above", t.span, "remove it")
                seen.add(String(test.value))
                tests.push(test)
            }
            if (c.tests.length === 0 && i !== s.cases.length - 1) this.report("L0110", "`default` must come last", c.span)
            this.facts = new Map(start)
            if (key !== null && possible !== null) {
                const left = possible.filter((m) => (c.tests.length === 0 ? !seen.has(kindOf(m)) : tests.some((t) => t.value === kindOf(m))))
                if (left.length > 0) this.facts.set(key, { notNull: this.facts.get(key)?.notNull ?? false, members: left })
            }
            const body = this.loop(c.body, label)
            const falls = reachesEnd(body)
            if (falls && i !== s.cases.length - 1) {
                this.report("L0418", "this case would continue into the next one", c.span, "end it with `break;` or `return`")
            }
            const last = body.at(-1)
            if (falls) ends.push(this.facts)
            // `break` at the end of a case only says what already happens.
            if (last?.kind === "break" && last.label === label) body.pop()
            if (c.tests.length === 0) otherwise = body
            else cases.push({ tests, body })
        })
        const missing = texts?.filter((t) => !seen.has(t)) ?? null
        if (otherwise === null && type.kind !== "unknown") {
            if (missing === null) this.report("L0419", `\`switch\` on \`${typeName(type)}\` needs a \`default\``, value.span, "add `default:` for every other value")
            else if (missing.length > 0) this.report("L0419", `not every case is handled: ${missing.map((t) => `"${t}"`).join(", ")} ${missing.length === 1 ? "is" : "are"} missing`, value.span, `add \`case "${missing[0]}":\``)
        }
        this.facts = ends.length > 0 ? ends.reduce(both) : start
        label.broken = cases.some((c) => containsBreak(c.body, label)) || (otherwise !== null && containsBreak(otherwise, label))
        return { kind: "switch", value: this.shown(value), cases, otherwise, label }
    }

    private return(s: Statement & { kind: "return" }): IrStatement {
        if (s.value === null) {
            if (this.result.kind !== "void" && this.result.kind !== "unknown") {
                this.report("L0403", `this function must return \`${typeName(this.result)}\``, s.span, "add a value after `return`")
            }
            return { kind: "return", value: null }
        }
        const raw = this.expression(s.value, this.result)
        if (this.result.kind === "void") {
            this.report("L0403", "this function returns nothing", s.value.span, "remove the value, or change the result type")
            return { kind: "return", value: null }
        }
        return { kind: "return", value: this.owned(raw, this.result) }
    }

    private assert(e: Expression & { kind: "call" }): IrStatement {
        const [value] = e.arguments
        if (e.arguments.length !== 1 || value === undefined) {
            this.report("L0407", `\`assert\` takes 1 value but got ${e.arguments.length}`, e.span)
            return { kind: "do", value: this.invalid(e.span) }
        }
        const condition = this.condition(value)
        this.learn(condition, true)
        return { kind: "assert", condition, text: this.text(value.span), span: e.span }
    }

    private condition(e: Expression): IrExpression {
        const value = this.settle(this.expression(e))
        if (!sameType(value.type, BOOLEAN)) {
            const text = this.text(e.span)
            const { type } = value
            const fix = isNumber(type) ? `write \`${text} !== 0\`` : type.kind === "string" ? `write \`${text} !== ""\`` : type.kind === "nullable" ? `write \`${text} !== null\`` : null
            this.report("L0405", `a condition must be \`boolean\`, but this is \`${typeName(type)}\``, value.span, fix)
        }
        return value
    }

    // What earlier checks have proved

    private learn(condition: IrExpression, holds: boolean): void {
        if (condition.kind === "unary" && condition.operator === "!") return this.learn(condition.value, !holds)
        if (condition.kind === "isNull") {
            const key = keyOf(condition.of)
            if (key !== null && !holds) this.facts.set(key, { members: this.facts.get(key)?.members ?? null, notNull: true })
            return
        }
        if (condition.kind !== "binary") return
        const outcome = this.outcomes.get(condition)
        if (outcome !== undefined) {
            this.facts = new Map(holds ? outcome.yes : outcome.no)
            return
        }
        const { operator, left, right } = condition
        if (operator !== "===" && operator !== "!==") return
        const [tag, text] = left.kind === "tag" ? [left, right] : [right, left]
        if (tag.kind !== "tag" || text.kind !== "string") return
        const key = keyOf(tag.of)
        if (key === null) return
        const possible = this.facts.get(key)?.members ?? (tag.of.type as UnionType).members
        const members = possible.filter((m) => (kindOf(m) === text.value) === ((operator === "===") === holds))
        if (members.length > 0) this.facts.set(key, { notNull: this.facts.get(key)?.notNull ?? false, members })
    }

    /** After `place = value`, the type of the value is known more exactly than the type of the place. */
    private remember(key: string, type: Type, value: Type): void {
        const inner = type.kind === "nullable" ? type.inner : type
        const notNull = type.kind === "nullable" && value.kind !== "nullable" && value.kind !== "null" && value.kind !== "unknown"
        const members = inner.kind === "union" && value.kind === "object" ? [value] : null
        if (notNull || members !== null) this.facts.set(key, { notNull, members })
    }

    private forget(place: IrExpression): void {
        // Changing what is inside a checked value leaves the check of the value itself in place.
        const before = keyOf(place)
        const fact = before === null ? undefined : this.facts.get(before)
        // Everything inside a changed place may be different, including behind an index.
        let at = place
        while (keyOf(at) === null && isPlace(at) && "of" in at) at = at.of
        const key = keyOf(at)
        if (key !== null) for (const k of this.facts.keys()) if (k === key || k.startsWith(`${key}.`)) this.facts.delete(k)
        if (before !== null && fact !== undefined) {
            if (place.kind === "member") this.facts.set(before, fact)
            else if (place.kind === "open" && fact.notNull) this.facts.set(before, { notNull: true, members: null })
        }
    }

    /** A loop body can run again, so nothing it changes is certain at its start. */
    private forgetChanged(node: object): void {
        const changed = new Set<string>()
        const root = (e: Expression, inner: ReadonlySet<string>): void => {
            if (e.kind === "name") {
                if (!inner.has(e.name)) changed.add(e.name)
            } else if (e.kind === "member") root(e.object, inner)
            else if (e.kind === "index") root(e.list, inner)
        }
        // `inner` has the variables declared inside the loop, which may share a name with one outside.
        const search = (part: object, inner: ReadonlySet<string>): void => {
            if ("kind" in part) {
                const n = part as AnyNode
                if (n.kind === "assign") root(n.target, inner)
                else if (n.kind === "mark") root(n.value, inner)
                else if (n.kind === "call" && n.callee.kind === "member" && changingMethods.has(n.callee.name.text)) root(n.callee.object, inner)
                if (n.kind === "for") {
                    search(n.list, inner)
                    return search(n.body, new Set([...inner, n.name.text]))
                }
                if (n.kind === "block") {
                    const names = new Set(inner)
                    for (const s of n.statements) {
                        search(s, names)
                        if (s.kind === "variable") names.add(s.name.text)
                    }
                    return
                }
            } else if ("body" in part && "name" in part) {
                // The block of a `catch`.
                return search(part.body as object, new Set([...inner, (part.name as Name).text]))
            }
            for (const [key, value] of Object.entries(part)) if (key !== "span" && typeof value === "object" && value !== null) search(value as object, inner)
        }
        search(node, new Set())
        for (const name of changed) {
            const variable = this.lookUp(name)
            if (variable !== null) this.forget(this.placeOf(variable, variable.local.span))
        }
    }

    /** Adds what is known about a place: `User | null` becomes `User` after a check. */
    private narrow(place: IrPlace): IrPlace {
        const key = keyOf(place)
        const fact = key === null ? undefined : this.facts.get(key)
        if (fact === undefined) return place
        let result = place
        if (fact.notNull && result.type.kind === "nullable") {
            result = { kind: "open", of: result, type: result.type.inner, span: place.span }
        }
        if (fact.members?.length === 1 && result.type.kind === "union") {
            const member = fact.members[0]!
            result = { kind: "member", of: result, member, type: member, span: place.span }
        }
        return result
    }

    // Using places

    private use(place: IrExpression, how: "copy" | "view" | "change" | "move"): IrExpression {
        return { kind: "use", how, place, type: place.type, span: place.span }
    }

    /** Free values are copied out of their place. Objects stay a place until it is clear what happens to them. */
    private settle(e: IrExpression): IrExpression {
        return isPlace(e) && isFree(e.type) ? this.use(e, "copy") : e
    }

    /** Looks at a value, also when it has no name. */
    private look(e: IrExpression): IrExpression {
        return e.kind === "invalid" || (e.kind === "use" && e.how === "view") ? e : this.use(e, "view")
    }

    /** For operators and printing, which only look at text. */
    private shown(e: IrExpression): IrExpression {
        return e.kind === "use" && e.how === "copy" && e.type.kind === "string" ? { ...e, how: "view" } : e
    }

    /** Looks at a copy of the text instead of the text itself. */
    private detached(e: IrExpression): IrExpression {
        const isText = e.kind === "use" && e.how === "view" && e.type.kind === "string" && isPlace(e.place)
        return isText ? this.use(this.use(e.place, "copy"), "view") : e
    }

    /** Whether a place can be emptied. With `parts`, that includes a field of an object we own. */
    private canMove(place: IrExpression, parts: boolean): boolean {
        const root = rootOf(place)
        if (root !== null && (root.kind === "constant" || root.local.storage !== "owner")) return false
        for (let at: IrExpression = place; isPlace(at) && at !== root; at = (at as { of: IrExpression }).of) {
            if (at.kind === "index" || at.kind === "lookup" || (at.kind === "field" && at.of.type.kind === "union")) return false
            if (at.kind === "field" && !parts && root !== null) return false
        }
        return true
    }

    /** Undoes a check that made a type narrower, when the wider type is what is needed. */
    private fit(e: IrExpression, type: Type): IrExpression {
        const options: IrExpression[] = [e]
        let at = e
        while (at.kind === "open" || at.kind === "member") options.push((at = at.of))
        const inner = type.kind === "nullable" ? type.inner : type
        return options.find((o) => sameType(o.type, type)) ?? options.find((o) => sameType(o.type, inner)) ?? e
    }

    /** A value of this type that the receiver keeps. */
    private owned(raw: IrExpression, type: Type): IrExpression {
        let e = this.fit(raw, type)
        if (isPlace(e)) {
            if (isFree(e.type)) e = this.use(e, "copy")
            else if (type.kind !== "unknown" && !this.assignable(e.type, type)) return this.mismatch(e, type)
            else if (this.canMove(e, false)) e = this.use(e, "move")
            else {
                this.cannotTake(e)
                return this.invalid(e.span)
            }
        }
        return this.coerce(e, type)
    }

    private cannotTake(place: IrExpression): void {
        const text = this.text(place.span)
        const root = rootOf(place)
        const whole = root === null || keyOf(place) === keyOf(root)
        const clone = notCloneable(place.type) === null ? `write \`${text}.clone()\` for a second copy` : null
        if (root === null) {
            this.report("L0302", "this part cannot be taken out of a value that has no name", place.span, "store the whole value in a variable first")
        } else if (whole && root.kind === "local") {
            const lent = root.local.storage === "loan" || this.variableOf(root.local)?.kind === "parameter"
            this.report("L0302", lent ? `\`${text}\` is only lent to this function, so it cannot be kept or returned` : `\`${text}\` only looks at an object that belongs elsewhere`, place.span, clone, [{ span: root.local.span, label: "declared here" }])
        } else {
            const take = this.canMove(place, true) ? `write \`own ${text}\` to take it and give up the rest, or \`${text}.clone()\` for a copy` : clone
            this.report("L0302", `\`${text}\` still belongs to \`${this.text(root.span)}\``, place.span, take)
        }
    }

    /** A value of this type that is only looked at. */
    private viewed(raw: IrExpression, type: Type): IrExpression {
        const e = this.fit(raw, type)
        if (isFree(e.type) || e.type.kind === "unknown" || e.kind === "null") {
            if (isPlace(e) && e.type.kind === "string" && type.kind === "string") return this.use(e, "view")
            const value = this.coerce(this.settle(e), type)
            const lent = type.kind === "string" || (value.kind === "null" && !isFree(type))
            return lent && value.kind !== "invalid" ? this.use(value, "view") : value
        }
        if (!isPlace(e)) {
            const value = this.coerce(e, type)
            return value.kind === "use" || value.kind === "invalid" ? value : this.use(value, "view")
        }
        if (sameType(e.type, type)) return this.use(e, "view")
        if (type.kind === "nullable" && sameType(e.type, type.inner)) {
            return { kind: "some", value: this.use(e, "view"), view: true, type, span: e.span }
        }
        if (this.assignable(e.type, type)) {
            this.report("L0302", `\`${typeName(e.type)}\` has to be turned into \`${typeName(type)}\` here, which needs its own copy`, e.span, `write \`${this.text(e.span)}.clone()\``)
            return this.invalid(e.span)
        }
        return this.mismatch(e, type)
    }

    private assignable(from: Type, to: Type): boolean {
        if (sameType(from, to)) return true
        if (to.kind === "nullable") return from.kind === "null" || this.assignable(from, to.inner) || (from.kind === "nullable" && this.assignable(from.inner, to.inner))
        if (to.kind === "union") return membersOf(from).length > 0 && membersOf(from).every((m) => to.members.includes(m))
        return from.kind === "choice" && to.kind === "string"
    }

    /** Turns a value into a type that includes it. Nothing is ever lost here. */
    private coerce(e: IrExpression, type: Type): IrExpression {
        if (sameType(e.type, type)) return e
        const span = e.span
        if (type.kind === "nullable") {
            if (e.type.kind === "null") return { kind: "null", type, span }
            if (e.type.kind !== "nullable" && this.assignable(e.type, type.inner)) {
                return { kind: "some", value: this.coerce(e, type.inner), view: false, type, span }
            }
        }
        if (type.kind === "union" && this.assignable(e.type, type)) return { kind: "widen", value: e, type, span }
        if (type.kind === "string" && e.type.kind === "choice") return { kind: "convert", value: e, type, span }
        return this.mismatch(e, type)
    }

    private mismatch(e: IrExpression, type: Type): IrExpression {
        const [found, wanted] = [typeName(e.type), typeName(type)]
        const text = this.text(e.span)
        if (isNumber(e.type) && isNumber(type)) {
            this.report("L0404", `expected \`${wanted}\` but this is \`${found}\``, e.span, `write \`${wanted}(${text})\``)
        } else if (e.type.kind === "nullable" && this.assignable(e.type.inner, type)) {
            this.mightBeNull(e)
        } else {
            const fix =
                type.kind === "string" && (isNumber(e.type) || e.type.kind === "boolean") ? `write \`\${${text}}\` in backticks`
                : isNumber(type) && e.type.kind === "string" ? "use `parseInt` or `parseFloat`"
                : e.type.kind === "void" ? "this call returns nothing"
                : null
            this.report("L0403", `expected \`${wanted}\` but this is \`${found}\``, e.span, fix)
        }
        return this.invalid(e.span)
    }

    private mightBeNull(e: IrExpression): void {
        const text = this.text(e.span)
        const named = keyOf(e.kind === "use" ? e.place : e) !== null
        this.report("L0420", "this might be `null`", e.span, named ? `check it first: \`if (${text} !== null) { ... }\`` : `store it in a \`const\` and check that it is not \`null\``)
    }

    // Expressions

    /** `expected` lets a plain value take the type it is used as. It never converts anything else. */
    private expression(e: Expression, expected: Type | null = null): IrExpression {
        const wanted = expected?.kind === "nullable" ? expected.inner : expected
        switch (e.kind) {
            case "int":
                return this.int(e.value, e.span, wanted)
            case "float": {
                const type = wanted?.kind === "float" ? wanted : FLOAT
                const stored = type.kind === "float" && type.bits === 32 ? Math.fround(e.value) : e.value
                if (!Number.isFinite(stored)) this.report("L0410", `this number does not fit in \`${typeName(type)}\``, e.span)
                return { kind: "float", value: e.value, type, span: e.span }
            }
            case "string":
                return this.string(e.value, e.span, wanted)
            case "boolean":
                return { kind: "boolean", value: e.value, type: BOOLEAN, span: e.span }
            case "null":
                return { kind: "null", type: NULL, span: e.span }
            case "template": {
                const parts = e.parts.map((p) => (typeof p === "string" ? p : this.printable(p)))
                return { kind: "text", parts, type: STRING, span: e.span }
            }
            case "name":
                return this.name(e.name, e.span)
            case "member":
                return this.member(e)
            case "index":
                return this.index(e)
            case "object":
                return this.object(e, wanted)
            case "array":
                return this.array(e, wanted)
            case "newMap": {
                const [key, value] = e.types
                const type = key !== undefined
                    ? this.names.resolve({ kind: "name", name: "Map", arguments: value === undefined ? [key] : e.types, span: e.span }, this.file)
                    : wanted
                if (type?.kind === "map" || type?.kind === "unknown") return { kind: "newMap", type, span: e.span }
                this.report("L0421", "it is not clear what this `Map` contains", e.span, "write `new Map<string, int>()` with the types you need")
                return this.invalid(e.span)
            }
            case "unary":
                return this.unary(e, expected)
            case "binary":
                return this.binary(e, expected)
            case "call":
                return this.call(e, expected, false)
            case "mark":
                return this.mark(e, expected)
            case "try": {
                const value = this.failing(e.value, expected, "`try`")
                if (value === null) return this.invalid(e.span)
                const error = (value as { throws: Type }).throws
                if (this.throws === null) {
                    this.report("L0702", "this function does not say that it can fail", e.span, `add \`throws ${typeName(error)}\` after the result type, or handle the error with \`catch\``)
                    return { ...this.invalid(e.span), type: value.type }
                }
                if (!this.assignable(error, this.throws)) {
                    const missing = membersOf(error).filter((m) => !membersOf(this.throws!).includes(m)).map((m) => m.name)
                    this.report("L0702", `this can also fail with \`${missing.join(" | ")}\``, e.span, `add it: \`throws ${typeName(this.throws)} | ${missing.join(" | ")}\``)
                }
                return { kind: "try", value, throws: this.throws, type: value.type, span: e.span } as IrExpression
            }
            case "catch":
                return this.catch(e, expected)
        }
    }

    /** A call that can fail, on its way into `try` or `catch`. */
    private failing(e: Expression, expected: Type | null, word: string): IrExpression | null {
        const value = e.kind === "call" ? this.call(e, expected, true) : this.expression(e, expected)
        if (value.type.kind === "unknown" && value.kind === "invalid") return null
        if ((value.kind === "call" || value.kind === "builtin") && value.throws !== null) return value
        this.report("L0704", `this cannot fail, so ${word} has no use here`, e.span, `remove ${word}`)
        return null
    }

    /** Without `used`, the value of the call is not needed, so the block may go on. */
    private catch(e: Expression & { kind: "catch" }, expected: Type | null, used = true): IrExpression {
        const value = this.failing(e.value, expected, "`catch`")
        if (value === null) return this.invalid(e.span)
        const before = new Map(this.facts)
        if (!("body" in e.other)) {
            const other = this.owned(this.expression(e.other, value.type), value.type)
            this.facts = both(before, this.facts)
            return { kind: "catch", value, other, type: value.type, span: e.span }
        }
        this.scopes.push(new Map())
        const local = this.declare(e.other.name, (value as { throws: Type }).throws, "const", "owner")
        const body = this.block(e.other.body)
        this.scopes.pop()
        if (!reachesEnd(body)) this.facts = before
        else {
            this.facts = both(before, this.facts)
            if (used && value.type.kind !== "void" && value.type.kind !== "unknown") {
                this.report("L0703", `this \`catch\` can end without giving a \`${typeName(value.type)}\``, e.other.body.span, "end it with `return`, `throw`, `break` or `continue`, or write `catch value` to use another value")
            }
        }
        return { kind: "catch", value, other: { local, body }, type: used ? value.type : VOID, span: e.span }
    }

    private mark(e: Expression & { kind: "mark" }, expected: Type | null): IrExpression {
        const raw = this.expression(e.value, expected)
        if (raw.type.kind === "unknown") return this.invalid(e.span)
        if (e.mode === "mut") {
            this.report("L0307", "`mut` is only used on a value in a call", e.span, "remove `mut`")
            return raw
        }
        if (!isPlace(raw) || isFree(raw.type)) {
            this.report("L0307", isPlace(raw) ? `\`${typeName(raw.type)}\` can be reused freely, so there is nothing to give away` : "this value is new and has no other owner", e.span, "remove `own`")
            return this.settle(raw)
        }
        const place = expected === null ? raw : this.fit(raw, expected)
        if (!this.canMove(place, true)) {
            this.cannotTake(place)
            return this.invalid(e.span)
        }
        return { ...this.use(place, "move"), span: e.span }
    }

    private int(value: bigint, span: Span, expected: Type | null): IrExpression {
        this.numbers.add(value)
        if (expected?.kind === "float") {
            const exact = expected.bits === 32 ? Math.fround(Number(value)) : Number(value)
            if (!Number.isFinite(exact) || BigInt(exact) !== value) {
                this.report("L0410", `\`${typeName(expected)}\` cannot hold ${value} exactly`, span)
            }
            return { kind: "float", value: Number(value), type: expected, span }
        }
        const type = expected?.kind === "int" ? expected : INT
        const { min, max } = intRange(type as Type & { kind: "int" })
        if (value < min || value > max) {
            this.report("L0410", `${value} does not fit in \`${typeName(type)}\``, span, `\`${typeName(type)}\` goes from ${min} to ${max}`)
        }
        return { kind: "int", value, type, span }
    }

    private string(value: string, span: Span, expected: Type | null): IrExpression {
        if (expected?.kind === "choice") {
            if (!expected.texts.includes(value)) {
                const near = closest(value, expected.texts)
                this.report("L0403", `"${value}" is not one of ${expected.texts.map((t) => `"${t}"`).join(", ")}`, span, near && `did you mean "${near}"?`)
                return this.invalid(span)
            }
            return { kind: "string", value, type: expected, span }
        }
        // `text[i] === "a"` compares bytes, and a byte is an ASCII character.
        if (expected?.kind === "int" && expected.bits === 8 && !expected.signed && /^[\0-\x7f]$/.test(value)) {
            return { kind: "int", value: BigInt(value.charCodeAt(0)), type: expected, span }
        }
        return { kind: "string", value, type: STRING, span }
    }

    private placeOf(variable: Variable, span: Span): IrPlace {
        return { kind: "local", local: variable.local, type: variable.local.type, span }
    }

    private name(name: string, span: Span): IrExpression {
        const variable = this.lookUp(name)
        if (variable !== null) return this.narrow(this.placeOf(variable, span))
        const entry = this.file.names.get(name)
        if (entry?.kind === "constant") {
            this.constant(entry)
            return { kind: "constant", id: entry.id, type: entry.type, span }
        }
        if (entry?.kind === "function") {
            if (entry.node.body === null) {
                this.report("L0802", `\`${name}\` is a C function and can only be called`, span)
                return this.invalid(span)
            }
            return { kind: "function", id: entry.id, type: entry.type, span }
        }
        if (entry?.kind === "type") this.report("L0403", `\`${name}\` is a type, not a value`, span)
        else if (reserved.has(name)) this.report("L0403", `\`${name}\` is built in and cannot be used as a value`, span)
        else this.unknownName(name, span)
        return this.invalid(span)
    }

    /** `known` is the object, when it was already looked at. */
    private member(e: Expression & { kind: "member" }, known: IrExpression | null = null): IrExpression {
        const name = e.name.text
        if (e.object.kind === "name" && this.isUnknown(e.object.name)) {
            if (e.object.name === "console") {
                this.report("L0208", "there is no `console` in Loha", e.span, "use `print(...)`")
                return this.invalid(e.span)
            }
            if (e.object.name === "Math") {
                if (name === "PI") return { kind: "float", value: Math.PI, type: FLOAT, span: e.span }
                this.report("L0417", `\`Math\` has no value named \`${name}\``, e.name.span, math.has(name) ? `call it: \`Math.${name}(...)\`` : null)
                return this.invalid(e.span)
            }
        }
        const object = known ?? this.expression(e.object)
        const type = object.type
        const base = { span: e.span }
        if (type.kind === "unknown") return this.invalid(e.span)
        if (type.kind === "nullable") {
            this.mightBeNull(object)
            return this.invalid(e.span)
        }
        const look = () => this.look(object)
        if (name === "length" && (type.kind === "array" || type.kind === "string")) {
            return { kind: "builtin", name: `${type.kind}_length`, arguments: [look()], throws: null, type: INT, ...base }
        }
        if (name === "size" && type.kind === "map") return { kind: "builtin", name: "map_size", arguments: [look()], throws: null, type: INT, ...base }
        if (type.kind === "union") {
            if (name === "kind") return { kind: "tag", of: look(), type: kindsOf(type), ...base }
            const having = type.members.filter((m) => m.fields.some((f) => f.name === name))
            const key = keyOf(object)
            const possible = (key === null ? null : this.facts.get(key)?.members) ?? type.members
            const shared = sharedField(type, name)
            if (shared !== null && possible.every((m) => having.includes(m))) return this.narrow({ kind: "field", of: object, name, type: shared, ...base })
            if (having.length > 0 && possible.every((m) => having.includes(m))) {
                this.report("L0424", `\`${name}\` does not have the same type in every part of \`${typeName(type)}\``, e.name.span, "check the `kind` first")
            } else if (having.length === 0) this.report("L0417", `no part of \`${typeName(type)}\` has a field \`${name}\``, e.name.span)
            else this.report("L0424", `\`${name}\` can only be read once the \`kind\` is known`, e.name.span, `check it first: \`if (${this.text(object.span)}.kind === "${kindOf(having[0]!)}") { ... }\``)
            return this.invalid(e.span)
        }
        if (type.kind === "object") {
            const field = type.fields.find((f) => f.name === name)
            if (field !== undefined) return this.narrow({ kind: "field", of: object, name, type: field.type, ...base })
            const near = closest(name, type.fields.map((f) => f.name))
            this.report("L0417", `\`${typeName(type)}\` has no field \`${name}\``, e.name.span, near && `did you mean \`${near}\`?`)
            return this.invalid(e.span)
        }
        const methods = methodsOf(type)
        const near = name === "length" ? "size" : name === "size" ? "length" : closest(name, Object.keys(methods))
        const fix = Object.hasOwn(methods, name) || name === "clone" || name === "get" ? `call it: \`${name}(...)\`` : type.kind === "array" && Object.hasOwn(arrayHints, name) ? arrayHints[name]! : near && `did you mean \`${near}\`?`
        this.report("L0417", `\`${typeName(type)}\` has no field \`${name}\``, e.name.span, fix)
        return this.invalid(e.span)
    }

    private index(e: Expression & { kind: "index" }): IrExpression {
        const list = this.expression(e.list)
        const index = this.settle(this.expression(e.index))
        const type = list.type
        if (type.kind === "unknown") return this.invalid(e.span)
        if (type.kind === "nullable") {
            this.mightBeNull(list)
            return this.invalid(e.span)
        }
        if (type.kind !== "array" && type.kind !== "string") {
            this.report("L0406", `\`[ ]\` does not work on \`${typeName(type)}\``, e.span, type.kind === "map" ? "use `.get(key)` and `.set(key, value)`" : type.kind === "object" ? "use `.` and the name of the field" : null)
            return this.invalid(e.span)
        }
        if (index.type.kind !== "int" && index.type.kind !== "unknown") {
            this.report("L0403", `a position must be a whole number, but this is \`${typeName(index.type)}\``, index.span, index.type.kind === "float" ? `write \`int(${this.text(index.span)})\`` : null)
        }
        if (type.kind === "string") {
            return { kind: "builtin", name: "string_at", arguments: [this.look(list), index], throws: null, type: namedTypes.get("uint8")!, span: e.span }
        }
        return { kind: "index", of: list, index, type: type.item, span: e.span }
    }

    private object(e: Expression & { kind: "object" }, wanted: Type | null): IrExpression {
        let type = wanted
        if (type?.kind === "union") {
            const kind = e.fields.find((f) => f.name.text === "kind")?.value
            const kinds = type.members.map(kindOf)
            if (kind?.kind !== "string") {
                this.report("L0417", `this object needs a \`kind\`: ${kinds.map((k) => `"${k}"`).join(", ")}`, e.span)
                return this.invalid(e.span)
            }
            const member = type.members.find((m) => kindOf(m) === kind.value)
            if (member === undefined) {
                const near = closest(kind.value, kinds)
                this.report("L0403", `"${kind.value}" is not one of ${kinds.map((t) => `"${t}"`).join(", ")}`, kind.span, near && `did you mean "${near}"?`)
                return this.invalid(e.span)
            }
            type = member
        }
        if (type?.kind !== "object") {
            for (const f of e.fields) this.expression(f.value)
            if (type === null) this.report("L0421", "it is not clear which type this object has", e.span, "give the variable a type, as in `const user: User = { ... };`")
            else if (type.kind !== "unknown") this.report("L0403", `expected \`${typeName(type)}\` but this is an object`, e.span)
            return this.invalid(e.span)
        }
        const seen = new Set<string>()
        const fields: { name: string; value: IrExpression }[] = []
        for (const { name, value } of e.fields) {
            const field = type.fields.find((f) => f.name === name.text)
            if (field === undefined) {
                const near = closest(name.text, type.fields.map((f) => f.name))
                this.report("L0417", `\`${typeName(type)}\` has no field \`${name.text}\``, name.span, near && `did you mean \`${near}\`?`)
                this.expression(value)
                continue
            }
            if (seen.has(name.text)) this.report("L0417", `\`${name.text}\` is given twice`, name.span, "remove one")
            seen.add(name.text)
            fields.push({ name: name.text, value: this.owned(this.expression(value, field.type), field.type) })
        }
        const missing = type.fields.filter((f) => !seen.has(f.name)).map((f) => f.name)
        if (missing.length > 0) {
            this.report("L0417", `\`${typeName(type)}\` also needs ${missing.map((m) => `\`${m}\``).join(", ")}`, e.span, `add \`${missing[0]}: ...\``)
        }
        return { kind: "object", fields, type, span: e.span }
    }

    private array(e: Expression & { kind: "array" }, wanted: Type | null): IrExpression {
        let item: Type | null = wanted?.kind === "array" ? wanted.item : wanted?.kind === "unknown" ? UNKNOWN : null
        const items: IrExpression[] = []
        for (const node of e.items) {
            let raw = this.expression(node, item)
            if (item === null) raw = widened(raw)
            item ??= raw.type.kind === "null" ? null : raw.type
            items.push(item === null ? raw : this.owned(raw, item))
        }
        // A `null` in front was read before the type was clear.
        const clear = item
        if (clear !== null) items.forEach((e, i) => (items[i] = e.kind === "null" && e.type.kind === "null" ? this.owned(e, clear) : e))
        if (item === null) {
            this.report("L0421", "it is not clear what this array contains", e.span, "give the variable a type, as in `const list: int[] = [];`")
            return this.invalid(e.span)
        }
        if (item.kind === "void") {
            this.report("L0403", "this call returns nothing, so it cannot be an item", e.span)
            return this.invalid(e.span)
        }
        return { kind: "array", items, type: arrayOf(item), span: e.span }
    }

    private unary(e: Expression & { kind: "unary" }, expected: Type | null): IrExpression {
        const wanted = expected?.kind === "nullable" ? expected.inner : expected
        if (e.operator === "-" && e.value.kind === "int") return this.int(-e.value.value, e.span, wanted)
        const value = this.settle(this.expression(e.value, e.operator === "!" ? null : expected))
        const type = value.type
        if (type.kind === "unknown") return this.invalid(e.span)
        const works = { "!": type.kind === "boolean", "~": type.kind === "int", "-": isNumber(type) }[e.operator]
        if (!works) {
            if (type.kind === "nullable") this.mightBeNull(value)
            else this.report("L0406", `\`${e.operator}\` does not work on \`${typeName(type)}\``, e.span)
            return this.invalid(e.span)
        }
        if (e.operator === "-" && type.kind === "int" && !type.signed) {
            this.report("L0406", `\`${typeName(type)}\` cannot be negative`, e.span, "convert it to `int` first")
            return this.invalid(e.span)
        }
        return { kind: "unary", operator: e.operator, value, type, span: e.span }
    }

    private binary(e: Expression & { kind: "binary" }, expected: Type | null = null): IrExpression {
        const op = e.operator
        const equality = op === "===" || op === "!=="
        const compares = equality || ["<", ">", "<=", ">="].includes(op)
        const joins = op === "&&" || op === "||"
        const base = { span: e.span }

        if (equality && (e.left.kind === "null" || e.right.kind === "null")) {
            let value = this.expression(e.left.kind === "null" ? e.right : e.left)
            while (value.kind === "open" || value.kind === "member") value = value.of
            if (value.type.kind === "unknown") return { ...this.invalid(e.span), type: BOOLEAN }
            if (value.type.kind !== "nullable") {
                this.report("L0403", `\`${typeName(value.type)}\` is never \`null\``, e.span, "remove this check")
                return { ...this.invalid(e.span), type: BOOLEAN }
            }
            const test: IrExpression = { kind: "isNull", of: isPlace(value) ? this.use(value, "view") : value, type: BOOLEAN, ...base }
            return op === "===" ? test : { kind: "unary", operator: "!", value: test, type: BOOLEAN, ...base }
        }
        if (joins) {
            const left = this.settle(this.expression(e.left))
            const after = this.facts
            /** What is certain after an answer, starting from what was certain before it. */
            const learned = (from: Facts, condition: IrExpression, holds: boolean): Facts => {
                this.facts = new Map(from)
                this.learn(condition, holds)
                return this.facts
            }
            const skipped = learned(after, left, op === "||")
            this.facts = learned(after, left, op === "&&")
            const right = this.settle(this.expression(e.right))
            const ran = this.facts
            const [yes, no] = [learned(ran, right, true), learned(ran, right, false)]
            const outcome = op === "&&" ? { yes, no: both(skipped, no) } : { yes: both(skipped, yes), no }
            this.facts = both(skipped, ran)
            if (left.type.kind === "unknown" || right.type.kind === "unknown") return { ...this.invalid(e.span), type: BOOLEAN }
            const wrong = [left, right].find((s) => s.type.kind !== "boolean")
            if (wrong !== undefined) {
                const fix = isNumber(wrong.type) ? "compare each side, as in `a !== 0`" : wrong.type.kind === "nullable" ? `write \`${this.text(wrong.span)} !== null\`` : null
                this.report("L0406", `\`${op}\` does not work on \`${typeName(wrong.type)}\``, e.span, fix)
                return { ...this.invalid(e.span), type: BOOLEAN }
            }
            const result: IrExpression = { kind: "binary", operator: op, left, right, type: BOOLEAN, ...base }
            this.outcomes.set(result, outcome)
            return result
        }

        // Plain values take the type of the other side, so `price * 2` works for a float.
        let outer = compares ? null : expected?.kind === "nullable" ? expected.inner : expected
        if (outer?.kind === "float" && isPlainInt(e.left) && isPlainInt(e.right)) outer = null
        let left: IrExpression
        let right: IrExpression
        const operand = (x: Expression, type: Type | null) => this.settle(this.expression(x, type))
        if ((isPlainValue(e.left) && !isPlainValue(e.right)) || (isPlainInt(e.left) && !isPlainInt(e.right))) {
            right = operand(e.right, outer)
            left = operand(e.left, right.type)
        } else {
            left = operand(e.left, outer)
            right = operand(e.right, left.type)
        }
        if (left.type.kind === "unknown" || right.type.kind === "unknown") {
            // The result of a comparison is known even when the values are not.
            return compares ? { ...this.invalid(e.span), type: BOOLEAN } : this.invalid(e.span)
        }
        if (equality && isFree(left.type) && isFree(right.type) && !sameType(left.type, right.type)) {
            // `position === 3` works when `position` may be null.
            if (left.type.kind === "nullable" && sameType(left.type.inner, right.type)) right = this.coerce(right, left.type)
            else if (right.type.kind === "nullable" && sameType(right.type.inner, left.type)) left = this.coerce(left, right.type)
        }
        const type = left.type
        const invalid = () => (compares ? { ...this.invalid(e.span), type: BOOLEAN } : this.invalid(e.span))
        if (!compares && (type.kind === "nullable" || right.type.kind === "nullable")) {
            this.mightBeNull(type.kind === "nullable" ? left : right)
            return invalid()
        }
        if (!sameType(type, right.type)) {
            this.differentTypes(e, left, right)
            return invalid()
        }
        const works =
            equality ? isFree(type) && !["void", "function", "null"].includes(type.kind)
            : compares || op === "+" ? isNumber(type) || type.kind === "string"
            : ["&", "|", "^", "<<", ">>"].includes(op) ? type.kind === "int"
            : isNumber(type)
        if (!works) {
            const fix =
                type.kind === "boolean" && (op === "&" || op === "|") ? `use \`${op}${op}\``
                : equality ? "compare their fields"
                : null
            this.report("L0406", `\`${op}\` does not work on \`${typeName(type)}\``, e.span, fix)
            return invalid()
        }
        return { kind: "binary", operator: op, left: this.shown(left), right: this.shown(right), type: compares ? BOOLEAN : type, ...base }
    }

    private differentTypes(e: Expression & { kind: "binary" }, left: IrExpression, right: IrExpression): void {
        const [a, b] = [left.type, right.type]
        const names = `\`${typeName(a)}\` and \`${typeName(b)}\``
        if (isNumber(a) && isNumber(b)) {
            // Suggest converting towards the type that keeps more.
            const toLeft = a.kind === b.kind ? (a as { bits: number }).bits >= (b as { bits: number }).bits : a.kind === "float"
            const target = typeName(toLeft ? a : b)
            const side = this.text((toLeft ? right : left).span)
            this.report("L0404", `${names} cannot be mixed with \`${e.operator}\``, e.span, `write \`${target}(${side})\``)
        } else if (e.operator === "+" && (a.kind === "string" || b.kind === "string")) {
            this.report("L0403", `${names} cannot be joined with \`+\``, e.span, "use backticks, as in `Total: ${count}`")
        } else {
            const bits = ["&", "|", "^"].includes(e.operator) && b.kind === "boolean"
            this.report("L0403", `\`${e.operator}\` needs the same type on both sides, but got ${names}`, e.span, bits ? "put parentheses around the bitwise part" : null)
        }
    }

    // Calls

    private call(e: Expression & { kind: "call" }, expected: Type | null, handled: boolean): IrExpression {
        const value = this.callAny(e, expected)
        if (!handled && (value.kind === "call" || value.kind === "builtin") && value.throws !== null) {
            const text = this.text(e.span)
            this.report("L0701", `this can fail with \`${typeName(value.throws)}\``, e.span, `write \`try ${text}\` to pass the error on, or \`${text} catch (error) { ... }\` to handle it`)
        }
        return value
    }

    private callAny(e: Expression & { kind: "call" }, expected: Type | null): IrExpression {
        if (e.callee.kind === "member") return this.method(e, e.callee, expected)
        if (e.callee.kind !== "name") {
            const callee = this.expression(e.callee)
            return this.callValue(e, callee)
        }
        const name = e.callee.name
        const variable = this.lookUp(name)
        if (variable !== null) return this.callValue(e, this.name(name, e.callee.span), variable.local.span)

        const entry = this.file.names.get(name)
        if (entry?.kind === "function") {
            const parameters = entry.type.parameters.map((p, i) => ({ ...p, name: entry.node.parameters[i]!.name.text }))
            const values = this.arguments(e, name, parameters, 0, entry.span)
            if (entry.node.body === null) {
                this.needsUnsafe(e.span, `\`${name}\` is a C function`)
                for (const v of values) {
                    if (v.type.kind === "function" && v.kind !== "function") this.report("L0802", "C needs the name of a function here", v.span, "pass a function of this program directly")
                }
                return { kind: "extern", name, arguments: values, type: entry.type.result, span: e.span }
            }
            return { kind: "call", callee: entry.id, arguments: values, throws: entry.type.throws, type: entry.type.result, span: e.span }
        }
        if (entry !== undefined) {
            e.arguments.forEach((a) => this.expression(a))
            this.report("L0413", `\`${name}\` is a ${entry.kind}, not a function`, e.callee.span, null, [{ span: entry.span, label: "declared here" }])
            return this.invalid(e.span)
        }
        const signature = builtInFunctions.get(name)
        if (signature !== undefined) return this.builtin(e, name, signature)
        return this.special(e, name, expected)
    }

    private callValue(e: Expression & { kind: "call" }, callee: IrExpression, declared: Span | null = null): IrExpression {
        if (callee.type.kind !== "function") {
            e.arguments.forEach((a) => this.expression(a.kind === "mark" ? a.value : a))
            if (callee.type.kind !== "unknown") {
                const text = this.text(callee.span)
                this.report("L0413", `\`${text}\` is a value, not a function`, callee.span, null, declared === null ? [] : [{ span: declared, label: "declared here" }])
            }
            return this.invalid(e.span)
        }
        const type: FunctionType = callee.type
        const values = this.arguments(e, this.text(callee.span), type.parameters.map((p, i) => ({ ...p, name: String.fromCharCode(97 + (i % 26)) })), 0, declared)
        return { kind: "call", callee: this.settle(callee), arguments: values, throws: type.throws, type: type.result, span: e.span }
    }

    private builtin(e: Expression & { kind: "call" }, name: string, s: Signature, self: IrExpression[] = [], shown = name): IrExpression {
        const values = this.arguments(e, shown, s.parameters.map((p) => ({ ...p, name: typeName(p.type) })), s.optional ?? 0, null)
        return { kind: "builtin", name, arguments: [...self, ...values], throws: s.throws ?? null, type: s.result, span: e.span }
    }

    private arguments(
        e: Expression & { kind: "call" },
        name: string,
        parameters: { mode: Mode; type: Type; name: string }[],
        optional: number,
        declared: Span | null,
    ): IrExpression[] {
        const given = e.arguments.length
        if (given > parameters.length || given < parameters.length - optional) {
            e.arguments.forEach((a) => this.expression(a.kind === "mark" ? a.value : a))
            const wanted = parameters.map((p) => (p.name === typeName(p.type) ? p.name : `${p.name}: ${typeName(p.type)}`)).join(", ")
            const amount = optional > 0 ? `${parameters.length - optional} to ${parameters.length} values` : count(parameters.length, "value")
            this.report("L0407", `\`${name}\` takes ${amount} but got ${given}`, e.span, `call it as \`${name}(${wanted})\``, declared === null ? [] : [{ span: declared, label: "declared here" }])
            return []
        }
        // Text is copied, which is cheap, when the call also changes something the text may be part of.
        const changes = e.arguments.some((a) => a.kind === "mark")
        return e.arguments.map((a, i) => {
            const value = this.argument(a, parameters[i]!.mode, parameters[i]!.type)
            return changes ? this.detached(value) : value
        })
    }

    private argument(e: Expression, mode: Mode, type: Type): IrExpression {
        const text = this.text((e.kind === "mark" ? e.value : e).span)
        if (e.kind === "mark" && e.mode !== mode) {
            const raw = this.expression(e.value, type)
            const what = mode === "read" ? "only looks at this value" : mode === "mut" ? "changes this value" : "keeps this value"
            if (raw.type.kind !== "unknown") this.report("L0303", `the function ${what}`, e.span, `write \`${mode === "read" ? "" : `${mode} `}${text}\``)
            return this.invalid(e.span)
        }
        if (mode === "read") return this.viewed(this.expression(e, type), type)
        if (mode === "mut") {
            const raw = this.fit(this.expression(e.kind === "mark" ? e.value : e, type), type)
            if (raw.type.kind === "unknown") return raw
            if (e.kind !== "mark" && isPlace(raw)) {
                this.report("L0303", "the function changes this value, so the call has to show it", e.span, `write \`mut ${text}\``)
                return this.invalid(e.span)
            }
            if (!sameType(raw.type, type)) return this.mismatch(raw, type)
            if (!this.mustChange(raw, e.span)) return this.invalid(e.span)
            this.forget(raw)
            return this.use(raw, "change")
        }
        const raw = this.expression(e, type)
        if (isPlace(raw) && !isFree(raw.type) && this.canMove(raw, false) && rootOf(raw) !== null) {
            this.report("L0303", "the function keeps this value, so the call has to show it", e.span, `write \`own ${text}\`, or \`${text}.clone()\` to keep yours`)
            return this.invalid(e.span)
        }
        return this.owned(raw, type)
    }

    private method(e: Expression & { kind: "call" }, callee: Expression & { kind: "member" }, expected: Type | null): IrExpression {
        const name = callee.name.text
        if (callee.object.kind === "name" && this.isUnknown(callee.object.name)) {
            if (callee.object.name === "Math") return this.math(e, name, expected)
            if (callee.object.name === "console") {
                this.report("L0208", "there is no `console` in Loha", callee.object.span, "use `print(...)`")
                return this.invalid(e.span)
            }
        }
        let object = this.expression(callee.object)
        const type = object.type
        const skip = () => {
            e.arguments.forEach((a) => this.expression(a.kind === "mark" ? a.value : a))
            return this.invalid(e.span)
        }
        if (type.kind === "unknown") return skip()
        if (name === "clone") {
            this.arguments(e, name, [], 0, null)
            const blocked = notCloneable(type)
            if (blocked !== null) {
                this.report("L0309", `\`${typeName(blocked)}\` cannot be copied`, e.span, "pass it to the functions that need it")
                return this.invalid(e.span)
            }
            if (isFree(type)) return this.settle(object)
            return { kind: "clone", value: isPlace(object) ? this.use(object, "view") : object, type, span: e.span }
        }
        if (type.kind === "nullable") {
            this.mightBeNull(object)
            return skip()
        }
        if (type.kind === "object" && type.fields.some((f) => f.name === name)) return this.callValue(e, this.member(callee, object))
        if (type.kind === "map" && name === "get") {
            const [key] = this.arguments(e, name, [{ mode: "read", type: type.key, name: "key" }], 0, null)
            if (key === undefined) return this.invalid(e.span)
            return { kind: "lookup", of: object, key, type: nullable(type.value), span: e.span }
        }
        const methods = methodsOf(type)
        const method = Object.hasOwn(methods, name) ? methods[name]! : null
        if (method === null) {
            if (type.kind === "array" && Object.hasOwn(arrayHints, name)) {
                this.report("L0206", `\`${name}\` is not in Loha`, callee.name.span, arrayHints[name]!)
            } else {
                skip()
                const near = closest(name, [...Object.keys(methods), "clone"])
                const fix = type.kind === "object" || type.kind === "union" ? `write a function: \`${name}(${this.text(object.span)})\`` : near && `did you mean \`${near}\`?`
                this.report("L0417", `\`${typeName(type)}\` has no \`${name}\``, callee.name.span, fix)
            }
            return this.invalid(e.span)
        }
        if (name === "slice" && notCloneable(type) !== null) {
            this.report("L0309", `\`${typeName(notCloneable(type)!)}\` cannot be copied`, e.span)
            return skip()
        }
        if (method.changes) {
            if (!this.mustChange(object, callee.object.span)) return skip()
            this.forget(object)
            object = this.use(object, "change")
        } else {
            object = this.look(object)
        }
        const result = this.builtin(e, `${type.kind}_${name}`, method, [object], name)
        if (method.changes && result.kind === "builtin") {
            result.arguments = result.arguments.map((a) => this.detached(a))
        }
        return result
    }

    private math(e: Expression & { kind: "call" }, name: string, expected: Type | null): IrExpression {
        if (name === "abs" || name === "min" || name === "max") {
            const wanted = name === "abs" ? 1 : 2
            if (e.arguments.length !== wanted) {
                this.report("L0407", `\`Math.${name}\` takes ${count(wanted, "value")} but got ${e.arguments.length}`, e.span)
                return this.invalid(e.span)
            }
            // A plain whole number adapts to the other value, so the other one goes first.
            const plainFirst = wanted === 2 && isPlainValue(e.arguments[0]!) && !isPlainInt(e.arguments[1]!)
            const order = plainFirst ? [1, 0] : [0, 1].slice(0, wanted)
            const values: IrExpression[] = []
            let type: Type | null = expected
            for (const i of order) {
                const value = this.settle(this.expression(e.arguments[i]!, type))
                type = value.type
                values[i] = value
            }
            const [a, b] = values
            if (values.some((v) => v.type.kind === "unknown")) return this.invalid(e.span)
            const wrong = values.find((v) => !isNumber(v.type))
            if (wrong !== undefined) {
                this.report("L0403", `\`Math.${name}\` needs numbers, but this is \`${typeName(wrong.type)}\``, wrong.span)
                return this.invalid(e.span)
            }
            if (b !== undefined && !sameType(a!.type, b.type)) return this.mismatch(b, a!.type)
            return { kind: "builtin", name: `math_${name}_${a!.type.kind}`, arguments: values, throws: null, type: a!.type, span: e.span }
        }
        const signature = math.get(name)
        if (signature === undefined) {
            const near = closest(name, [...math.keys(), "abs", "min", "max"])
            this.report("L0417", `\`Math\` has no \`${name}\``, e.callee.span, near && `did you mean \`${near}\`?`)
            return this.invalid(e.span)
        }
        return this.builtin(e, `math_${name}`, signature, [], `Math.${name}`)
    }

    /** Built-in functions whose types depend on what they are given. */
    private special(e: Expression & { kind: "call" }, name: string, expected: Type | null): IrExpression {
        const list = e.arguments
        const span = e.span
        const takes = (n: number, example: string) => {
            if (list.length === n) return true
            list.forEach((a) => this.expression(a.kind === "mark" ? a.value : a))
            this.report("L0407", `\`${name}\` takes ${count(n, "value")} but got ${list.length}`, span, `call it as \`${example}\``)
            return false
        }
        const builtin = (values: IrExpression[], type: Type): IrExpression => ({ kind: "builtin", name, arguments: values, throws: null, type, span })
        /** The value after `mut`, with the type it has. */
        const changed = (i: number): IrExpression => {
            const node = list[i]!
            const type = this.quietType(node.kind === "mark" ? node.value : node)
            return this.argument(node, "mut", type)
        }
        const target = namedTypes.get(name)
        if (target !== undefined && isNumber(target)) {
            if (!takes(1, `${name}(value)`)) return this.invalid(span)
            // A plain whole number is checked against the new type straight away: `uint8(300)` is an error.
            const plain = isPlainInt(list[0]!)
            const value = this.settle(this.expression(list[0]!, plain ? target : null))
            if (value.type.kind === "unknown") return { ...this.invalid(span), type: target }
            if (!isNumber(value.type)) {
                if (value.type.kind === "nullable") this.mightBeNull(value)
                else this.report("L0403", `\`${name}\` converts numbers, but this is \`${typeName(value.type)}\``, value.span, value.type.kind === "string" ? "use `parseInt` or `parseFloat`" : null)
                return { ...this.invalid(span), type: target }
            }
            return plain ? value : { kind: "convert", value, type: target, span }
        }
        switch (name) {
            case "print": {
                if (list.length !== 1) {
                    list.forEach((a) => this.expression(a))
                    this.report("L0407", `\`print\` takes 1 value but got ${list.length}`, span, "put the values in one text, as in `${a} ${b}`")
                    return this.invalid(span)
                }
                return builtin([this.printable(list[0]!)], VOID)
            }
            case "sort": {
                if (list.length !== 2 && !takes(1, "sort(mut list)")) return this.invalid(span)
                const array = changed(0)
                if (array.type.kind === "unknown") return this.invalid(span)
                if (array.type.kind !== "array") return this.mismatch(array, arrayOf(UNKNOWN))
                const item = array.type.item
                if (list.length === 1) {
                    if (!isNumber(item) && item.kind !== "string") {
                        this.report("L0403", `\`sort\` does not know the order of \`${typeName(item)}\``, span, "pass a function that compares two items, as in `sort(mut users, byAge)`")
                        return this.invalid(span)
                    }
                    return builtin([array], VOID)
                }
                const order: FunctionType = { kind: "function", parameters: [{ mode: "read", type: item }, { mode: "read", type: item }], result: INT, throws: null }
                return { ...builtin([array, this.owned(this.expression(list[1]!, order), order)], VOID), name: "sort_by" } as IrExpression
            }
            case "swap": {
                if (!takes(3, "swap(mut list, i, j)")) return this.invalid(span)
                const array = changed(0)
                const [i, j] = [this.owned(this.expression(list[1]!, INT), INT), this.owned(this.expression(list[2]!, INT), INT)]
                if (array.type.kind === "unknown") return this.invalid(span)
                if (array.type.kind !== "array") return this.mismatch(array, arrayOf(UNKNOWN))
                return builtin([array, i, j], VOID)
            }
            case "take": {
                if (!takes(1, "take(mut node.next)")) return this.invalid(span)
                const node = list[0]!
                // The full type is needed, also right after a check for null.
                let place = this.expression(node.kind === "mark" ? node.value : node)
                while (place.kind === "open" || place.kind === "member") place = place.of
                if (place.type.kind === "unknown") return this.invalid(span)
                if (place.type.kind !== "nullable") {
                    this.report("L0403", "`take` leaves `null` behind, so it needs a place that can be `null`", node.span)
                    return this.invalid(span)
                }
                if (node.kind !== "mark" || node.mode !== "mut") {
                    this.report("L0303", "`take` changes this value, so the call has to show it", node.span, `write \`take(mut ${this.text(place.span)})\``)
                    return this.invalid(span)
                }
                if (!this.mustChange(place, node.span)) return this.invalid(span)
                const key = keyOf(place)
                const known = key !== null && (this.facts.get(key)?.notNull ?? false)
                this.forget(place)
                const taken = builtin([this.use(place, "change")], place.type)
                return known ? { kind: "builtin", name: "opened", arguments: [taken], throws: null, type: place.type.inner, span } : taken
            }
            case "filled": {
                if (!takes(2, "filled(100, 0)")) return this.invalid(span)
                const amount = this.owned(this.expression(list[0]!, INT), INT)
                const wanted = expected?.kind === "array" ? expected.item : null
                const raw = this.expression(list[1]!, wanted)
                const type = wanted ?? raw.type
                if (type.kind === "unknown") return this.invalid(span)
                if (notCloneable(type) !== null) {
                    this.report("L0309", `\`${typeName(type)}\` cannot be copied`, raw.span)
                    return this.invalid(span)
                }
                return builtin([amount, this.owned(raw, type)], arrayOf(type))
            }
            case "assert":
                this.report("L0403", "`assert` is a statement and gives no value", span, "write it on a line of its own")
                return this.invalid(span)
            case "pointerTo": {
                this.needsUnsafe(span, "`pointerTo` gives a raw address")
                if (!takes(1, "pointerTo(mut value)")) return this.invalid(span)
                const value = changed(0)
                if (value.type.kind === "unknown") return this.invalid(span)
                return { ...builtin([value], { kind: "pointer", item: value.type.kind === "array" ? value.type.item : value.type }), name: value.type.kind === "array" ? "pointer_to_items" : "pointer_to" } as IrExpression
            }
            case "nullPointer":
                if (!takes(0, "nullPointer()")) return this.invalid(span)
                if (expected?.kind === "pointer") return builtin([], expected)
                this.report("L0421", "it is not clear what this pointer points to", span, "give it a type, as in `const p: Pointer<uint8> = nullPointer();`")
                return this.invalid(span)
            case "load":
            case "store":
            case "offset": {
                this.needsUnsafe(span, `\`${name}\` uses a raw address`)
                if (!takes(name === "load" ? 1 : 2, name === "load" ? "load(pointer)" : name === "store" ? "store(pointer, value)" : "offset(pointer, 1)")) return this.invalid(span)
                const pointer = this.settle(this.expression(list[0]!))
                if (pointer.type.kind === "unknown") return this.invalid(span)
                if (pointer.type.kind !== "pointer") {
                    this.report("L0403", `\`${name}\` needs a \`Pointer\`, but this is \`${typeName(pointer.type)}\``, pointer.span)
                    return this.invalid(span)
                }
                const { item } = pointer.type
                if (name === "offset") return builtin([pointer, this.owned(this.expression(list[1]!, INT), INT)], pointer.type)
                if (!isPlain(item) || item.kind === "void") {
                    this.report("L0802", `\`${name}\` works only on numbers, \`boolean\` and pointers`, span)
                    return this.invalid(span)
                }
                return name === "load" ? builtin([pointer], item) : builtin([pointer, this.owned(this.expression(list[1]!, item), item)], VOID)
            }
        }
        list.forEach((a) => this.expression(a.kind === "mark" ? a.value : a))
        if (name === "range") this.report("L0403", "`range` can only be used in `for (const i of range(0, 10))`", span)
        else if (name === "Number") this.report("L0206", "`Number(...)` is not in Loha", span, "use `parseInt` or `parseFloat` for text, or `int` and `float` for numbers")
        else if (name === "String" || name === "string") this.report("L0206", `\`${name}(...)\` is not in Loha`, span, "use backticks, as in `${value}`")
        else if (name === "Boolean" || name === "boolean") this.report("L0206", `\`${name}(...)\` is not in Loha`, span, "compare the value, as in `value !== 0`")
        else if (reserved.has(name)) this.report("L0413", `\`${name}\` is a type, not a function`, e.callee.span, name === "Map" ? "write `new Map<string, int>()`" : null)
        else this.unknownName(name, e.callee.span)
        return this.invalid(span)
    }

    /** The type of a place that is about to be checked again, without reporting anything twice. */
    private quietType(e: Expression): Type {
        const before = this.names.diagnostics.length
        const type = this.expression(e).type
        this.names.diagnostics.length = before
        return type
    }

    private needsUnsafe(span: Span, why: string): void {
        this.usesUnsafe = true
        if (this.unsafe === 0) this.report("L0801", `${why}, so Loha cannot check it`, span, "put it in `unsafe { ... }`")
    }

    // Helpers

    private printable(e: Expression): IrExpression {
        const value = this.settle(this.expression(e))
        const { type } = value
        if (["int", "float", "boolean", "string", "choice", "unknown"].includes(type.kind)) return this.shown(value)
        if (type.kind === "void") this.report("L0403", "this call returns nothing, so there is no value to show", value.span)
        else if (type.kind === "nullable") this.mightBeNull(value)
        else this.report("L0403", `\`${typeName(type)}\` cannot be shown as text`, value.span, type.kind === "object" ? "show its fields" : type.kind === "array" ? "go through its items" : null)
        return this.invalid(value.span)
    }

    private declare(name: Name, type: Type, kind: Variable["kind"], storage: Storage): Local {
        const local: Local = { id: this.nextId++, name: name.text, type, storage, span: name.span }
        if (this.scopes.length === 0) this.scopes.push(new Map())
        const scope = this.scopes.at(-1)!
        if (this.names.isFree(name, scope.get(name.text)?.local.span)) scope.set(name.text, { local, kind })
        return local
    }

    private lookUp(name: string): Variable | null {
        for (let i = this.scopes.length - 1; i >= 0; i--) {
            const found = this.scopes[i]!.get(name)
            if (found !== undefined) return found
        }
        return null
    }

    private variableOf(local: Local): Variable | null {
        for (const scope of this.scopes) for (const v of scope.values()) if (v.local === local) return v
        return null
    }

    private isUnknown(name: string): boolean {
        return this.lookUp(name) === null && !this.file.names.has(name)
    }

    private unknownName(name: string, span: Span): void {
        const entries = [...this.file.names].filter(([, e]: [string, Entry]) => e.kind !== "type").map(([n]) => n)
        const near = closest(name, [...this.scopes.flatMap((s) => [...s.keys()]), ...entries, ...builtInFunctions.keys(), "print", "range"])
        this.report("L0401", `there is nothing named \`${name}\` here`, span, near && `did you mean \`${near}\`?`)
    }

    private invalid(span: Span): IrExpression {
        return { kind: "invalid", type: UNKNOWN, span }
    }

    private text(span: Span): string {
        return this.names.files.find((f) => f.module.path === span.file)!.module.source.slice(span.start, span.end)
    }
}

/** Names a variable or a field inside it. Positions in arrays have no key, because they can move. */
function keyOf(e: IrExpression): string | null {
    switch (e.kind) {
        case "local":
            return String(e.local.id)
        case "open":
        case "member":
            return keyOf(e.of)
        case "use":
            return keyOf(e.place)
        case "field": {
            const of = keyOf(e.of)
            return of === null ? null : `${of}.${e.name}`
        }
        default:
            return null
    }
}

/** Undoes a check of the `kind`, so that a new variable gets the whole union as its type. */
function widened(e: IrExpression): IrExpression {
    if (e.kind === "member") return e.of
    if (e.kind !== "clone" || e.value.kind !== "use" || e.value.place.kind !== "member") return e
    const place = e.value.place.of
    return { ...e, value: { ...e.value, place, type: place.type }, type: place.type }
}

/** The type of a field of a union, or null when the parts that have it do not agree. */
function sharedField(type: UnionType, name: string): Type | null {
    const types = type.members.flatMap((m) => m.fields.filter((f) => f.name === name).map((f) => f.type))
    return name !== "kind" && types.length > 0 && types.every((t) => sameType(t, types[0]!)) ? types[0]! : null
}

function membersOf(type: Type): ObjectType[] {
    return type.kind === "object" ? [type] : type.kind === "union" ? type.members : []
}

/** What is certain after either of two paths. */
function both(a: Facts, b: Facts): Facts {
    const result: Facts = new Map()
    for (const [key, x] of a) {
        const y = b.get(key)
        if (y === undefined) continue
        const members = x.members === null || y.members === null ? null : [...new Set([...x.members, ...y.members])]
        const fact = { notNull: x.notNull && y.notNull, members }
        if (fact.notNull || fact.members !== null) result.set(key, fact)
    }
    return result
}

type AnyNode = Expression | Statement

/** Visits every part of a piece of syntax. */
function walk(node: object, visit: (node: AnyNode) => void): void {
    if ("kind" in node) visit(node as AnyNode)
    for (const [key, value] of Object.entries(node)) {
        if (key === "span" || typeof value !== "object" || value === null) continue
        walk(value as object, visit)
    }
}

function containsBreak(body: IrStatement[], label: Label): boolean {
    const search = (value: unknown): boolean => {
        if (typeof value !== "object" || value === null) return false
        if (Array.isArray(value)) return value.some(search)
        const node = value as Record<string, unknown>
        if (node.kind === "break" && node.label === label) return true
        return Object.entries(node).some(([key, v]) => !["type", "local", "label", "span", "member", "throws"].includes(key) && search(v))
    }
    // The last `break` of a case is not a jump: it is where the case ends anyway.
    return body.some(search)
}

function fitsC(type: Type): boolean {
    return type.kind === "int" || type.kind === "float" || type.kind === "boolean" || type.kind === "pointer" || type.kind === "unknown"
}

/** Whether C can call a function of this type. */
function isCallback(type: FunctionType): boolean {
    return type.throws === null && type.parameters.every((p) => p.mode === "read" && fitsC(p.type)) && (type.result.kind === "void" || fitsC(type.result))
}

function isPlainInt(e: Expression): boolean {
    return e.kind === "int" || (e.kind === "unary" && e.operator === "-" && e.value.kind === "int")
}

function isPlainValue(e: Expression): boolean {
    return isPlainInt(e) || e.kind === "string" || e.kind === "float" || (e.kind === "unary" && e.operator === "-" && e.value.kind === "float")
}

function count(n: number, word: string): string {
    return `${n} ${word}${n === 1 ? "" : "s"}`
}
