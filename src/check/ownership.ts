/**
 * Checks that every object is used only while it is there: not after it was
 * given away, and not through a view of something that has changed since.
 *
 * It follows the program in the order it runs. `lost` holds the variables that
 * cannot be used right now and why. Where paths meet, a variable lost on any
 * of them is lost. Loops are followed until nothing new is lost.
 */
import { diagnostic, type Diagnostic } from "../diagnostics/diagnostic"
import type { Span } from "../diagnostics/span"
import { isPlace, joined, rootOf, type IrExpression, type IrFunction, type IrProgram, type IrStatement, type Label, type Local } from "../ir/ir"
import { isFree } from "../ir/types"

interface Loss {
    why: "moved" | "changed" | "gone"
    span: Span
    /** The variable that something happened to. */
    name: string
}
/** null when the code cannot be reached. */
type State = Map<number, Loss> | null

/** One mention of a variable inside an expression. */
interface Mention {
    how: "copy" | "view" | "change" | "move"
    place: IrExpression
    root: Local
    /** The calls that are still waiting for this value, from the outside in. */
    calls: IrExpression[]
}

export function checkOwnership(program: IrProgram): Diagnostic[] {
    const found = new Map<string, Diagnostic>()
    const check = (body: IrStatement[], f: IrFunction | null) => new Ownership(found).run(body, f)
    for (const f of program.functions) check(f.body, f)
    for (const t of program.tests) check(t.body, null)
    return [...found.values()]
}

class Ownership {
    /** For each view, the variables that own what it may look at. */
    private readonly sources = new Map<number, Set<number>>()
    private readonly owners = new Map<number, Local>()
    private readonly exits = new Map<Label, { leave: State; repeat: State }>()
    /** What was lost at the start of each loop the last time. It can only grow. */
    private readonly starts = new Map<Label, State>()

    constructor(private readonly found: Map<string, Diagnostic>) {}

    run(body: IrStatement[], f: IrFunction | null): void {
        for (const promise of [...(f?.requires ?? []), ...(f?.ensures ?? [])]) this.expression(promise.condition, new Map())
        // A view of a view looks at the same owners, whatever the order of the statements.
        let size = -1
        while (size !== this.total()) {
            size = this.total()
            this.findSources(body)
        }
        this.block(body, new Map())
    }

    private total(): number {
        return [...this.sources.values()].reduce((sum, s) => sum + s.size, 0)
    }

    private findSources(body: IrStatement[]): void {
        for (const s of body) {
            switch (s.kind) {
                case "let":
                    if (s.local.storage === "view") this.link(s.local.id, s.value)
                    break
                case "set":
                    if (s.place.kind === "local" && s.place.local.storage === "view") this.link(s.place.local.id, s.value)
                    break
                case "each":
                    this.link(s.local.id, s.list)
                    this.link(-s.label.id, s.list)
                    if (isNameless(s.list)) {
                        const held = heldBy(s)
                        this.owners.set(held.id, held)
                        for (const view of [s.local.id, -s.label.id]) this.sources.get(view)!.add(held.id)
                    }
                    this.findSources(s.body)
                    break
                case "if":
                    this.findSources(s.then)
                    this.findSources(s.otherwise)
                    break
                case "switch":
                    for (const c of s.cases) this.findSources(c.body)
                    if (s.otherwise !== null) this.findSources(s.otherwise)
                    break
                case "while":
                case "range":
                case "block":
                    this.findSources(s.body)
            }
            const value = "value" in s ? s.value : null
            if (value !== null && value.kind === "catch" && "body" in value.other) this.findSources(value.other.body)
        }
    }

    private link(view: number, value: IrExpression): void {
        const set = this.sources.get(view) ?? new Set()
        this.sources.set(view, set)
        const place = value.kind === "some" ? value.value : value
        const root = place.kind === "use" ? rootOf(place.place) : null
        if (root?.kind === "local") for (const id of this.behind(root.local)) set.add(id)
    }

    /** The owners a variable stands for: itself, or what it looks at. */
    private behind(local: Local): Iterable<number> {
        if (local.storage !== "view") {
            this.owners.set(local.id, local)
            return [local.id]
        }
        return this.sources.get(local.id) ?? []
    }

    // Statements

    private block(body: IrStatement[], state: State): State {
        for (const s of body) state = this.statement(s, state)
        // Views from outside must not look at what is freed here.
        if (state !== null) {
            for (const s of body) {
                if (s.kind === "let" && s.local.storage === "owner" && !isFree(s.local.type)) state = this.lose(state, s.local, "gone", s.local.span)
            }
        }
        return state
    }

    private statement(s: IrStatement, state: State): State {
        if (state === null) return null
        switch (s.kind) {
            case "let": {
                const after = this.whole(s.value, state)
                return after === null ? null : without(after, s.local.id)
            }
            case "set": {
                // Positions come first, then the value, then the change.
                this.steady(s.place, [...this.indexes(s.place), ...(steps(s.place) > 1 ? [s.value] : [])])
                let after = this.indexUses(s.place, state)
                if (after === null) return null
                after = this.whole(s.value, after, this.indexes(s.place))
                const root = rootOf(s.place)
                if (after === null || root?.kind !== "local") return after
                if (s.place.kind === "local") {
                    if (root.local.storage === "view") return without(after, root.local.id)
                    return without(this.lose(after, root.local, "changed", s.span, true), root.local.id)
                }
                this.usable(root.local, s.place, after)
                return this.lose(after, root.local, "changed", s.span, true)
            }
            case "update":
            case "append": {
                const root = rootOf(s.place)
                const mentions = this.mentions(s.value)
                if (root?.kind === "local" && mentions.some((m) => (m.how === "change" || m.how === "move") && this.share(m.root, root.local))) {
                    this.conflict(s.place.span, root.local.name)
                }
                if (s.kind === "append") s.shares = root?.kind === "local" && mentions.some((m) => this.share(m.root, root.local))
                this.steady(s.place, this.indexes(s.place))
                let after = this.indexUses(s.place, state)
                if (after !== null) after = this.whole(s.value, after, this.indexes(s.place))
                if (after === null || root?.kind !== "local") return after
                this.usable(root.local, s.place, after)
                return this.lose(after, root.local, "changed", s.span, true)
            }
            case "do":
                return this.whole(s.value, state)
            case "assert":
                return this.whole(s.condition, state)
            case "block":
                return this.block(s.body, state)
            case "if": {
                const after = this.whole(s.condition, state)
                return meet(this.block(s.then, copy(after)), this.block(s.otherwise, copy(after)))
            }
            case "while": {
                const forever = s.condition.kind === "boolean" && s.condition.value
                return this.loop(s.label, state, (at) => {
                    const after = this.whole(s.condition, at!)
                    return { body: this.block(s.body, copy(after)), done: forever ? null : after }
                })
            }
            case "range": {
                const from = this.whole(s.from, state)
                const start = from === null ? null : this.whole(s.to, from)
                return this.loop(s.label, start, (at) => ({ body: this.block(s.body, copy(at)), done: at }))
            }
            case "each": {
                const start = this.whole(s.list, state)
                const list: Local = { id: -s.label.id, name: s.local.name, type: s.local.type, storage: "view", span: s.list.span }
                // Changes from before the loop do not matter: the list is read again here.
                const after = this.loop(s.label, start === null ? null : without(start, list.id), (at) => {
                    this.usable(list, s.list, at!)
                    return { body: this.block(s.body, without(at!, s.local.id)), done: at }
                })
                return after === null || !isNameless(s.list) ? after : this.lose(after, heldBy(s), "gone", s.list.span)
            }
            case "switch": {
                const start = this.whole(s.value, state)
                this.exits.set(s.label, { leave: null, repeat: null })
                let end: State = null
                for (const body of [...s.cases.map((c) => c.body), ...(s.otherwise === null ? [] : [s.otherwise])]) {
                    end = meet(end, this.block(body, copy(start)))
                }
                return meet(end, this.exits.get(s.label)!.leave)
            }
            case "return":
                if (s.value !== null) this.whole(s.value, state)
                return null
            case "throw":
                this.whole(s.value, state)
                return null
            case "break":
            case "continue": {
                const exit = this.exits.get(s.label)!
                if (s.kind === "break") exit.leave = meet(exit.leave, state)
                else exit.repeat = meet(exit.repeat, state)
                return null
            }
        }
    }

    private loop(label: Label, start: State, once: (at: State) => { body: State; done: State }): State {
        if (start === null) return null
        // Starting from the last result keeps loops inside loops from being followed again and again.
        let at: State = meet(start, this.starts.get(label) ?? null)
        while (true) {
            this.exits.set(label, { leave: null, repeat: null })
            const { body, done } = once(copy(at))
            const exit = this.exits.get(label)!
            const next = meet(at, meet(body, exit.repeat))
            this.starts.set(label, next)
            if (next!.size === at!.size) return meet(done, exit.leave)
            at = next
        }
    }

    // Expressions

    /** `also` are parts of the same statement that are worked out after the value. */
    private whole(e: IrExpression, state: Map<number, Loss>, also: IrExpression[] = []): State {
        this.findConflicts([...this.mentions(e), ...also.flatMap((a) => this.mentions(a))])
        return this.expression(e, state)
    }

    private expression(e: IrExpression, state: State): State {
        if (state === null) return null
        switch (e.kind) {
            case "use": {
                this.steady(e.place, this.indexes(e.place))
                state = this.indexUses(e.place, state)
                const root = rootOf(e.place)
                if (state === null || root?.kind !== "local") return state
                this.usable(root.local, e.place, state)
                // A change happens in the call, after every argument is known. See `call`.
                if (e.how !== "move" || isFree(e.type)) return state
                const lost = this.lose(state, root.local, "moved", e.span, true)
                return lost.set(root.local.id, { why: "moved", span: e.span, name: root.local.name })
            }
            case "binary": {
                const left = this.expression(e.left, state)
                const right = this.expression(e.right, copy(left))
                return e.operator === "&&" || e.operator === "||" ? meet(left, right) : right
            }
            case "call":
            case "extern":
            case "builtin": {
                if (e.kind === "call" && typeof e.callee !== "string") state = this.expression(e.callee, state)
                for (const a of e.arguments) state = this.expression(a, state)
                if (e.kind === "builtin" && e.name === "exit") return null
                for (const a of e.arguments) {
                    const root = a.kind === "use" && a.how === "change" ? rootOf(a.place) : null
                    if (state !== null && root?.kind === "local") state = this.lose(state, root.local, "changed", a.span, true)
                }
                return state
            }
            case "catch": {
                const after = this.expression(e.value, state)
                if (!("body" in e.other)) return meet(after, this.expression(e.other, copy(after)))
                return meet(after, this.block(e.other.body, copy(after)))
            }
            default:
                for (const part of parts(e)) state = this.expression(part, state)
                return state
        }
    }

    /** Positions and keys inside a place, and the value it starts from when that has no name. */
    private indexUses(place: IrExpression, state: State): State {
        for (const e of this.indexes(place)) state = this.expression(e, state)
        return state
    }

    /** Working out part of a statement must not change what the place is in: `list[next(mut list)]`. */
    private steady(place: IrExpression, parts: IrExpression[]): void {
        const root = rootOf(place)
        if (root?.kind !== "local") return
        for (const m of parts.flatMap((p) => this.mentions(p))) {
            if ((m.how === "change" || m.how === "move") && this.share(m.root, root.local)) this.conflict(m.place.span, m.root.name)
        }
    }

    private indexes(place: IrExpression): IrExpression[] {
        if (!isPlace(place)) return [place]
        if (!("of" in place)) return []
        const inner = this.indexes(place.of)
        return place.kind === "index" ? [...inner, place.index] : place.kind === "lookup" ? [...inner, place.key] : inner
    }

    private usable(local: Local, at: IrExpression, state: Map<number, Loss>): void {
        const loss = state.get(local.id)
        if (loss === undefined) return
        const { span } = at
        const again = loss.span.file === span.file && loss.span.start <= span.start && span.end <= loss.span.end
        if (local.id < 0) {
            this.report("L0305", `\`${loss.name}\` changes while this loop goes through it`, span, "go through a `.clone()`, or collect the changes and make them after the loop", loss.why === "moved" ? "given away here" : "changed here", loss)
        } else if (loss.why === "moved" && loss.name === local.name) {
            this.report("L0301", `\`${local.name}\` was moved and can't be used here`, span, `write \`${local.name}.clone()\` where it was moved, to keep both`, again ? "moved here, the last time through the loop" : "moved here", loss)
        } else if (loss.why === "gone" && loss.name === "") {
            this.report("L0305", `\`${local.name}\` looks at an item of a list that is gone`, span, `store the list in a variable before the loop, or make \`${local.name}\` a \`.clone()\``, "this list has no name, so it only exists during the loop", loss)
        } else {
            const what = loss.why === "gone" ? "no longer exists" : loss.why === "moved" ? "was moved since" : "has changed since"
            const label = loss.why === "gone" ? "it only exists in this block" : loss.why === "moved" ? "moved here" : "changed here"
            this.report("L0305", `\`${local.name}\` looks at \`${loss.name}\`, which ${what}`, span, `read it again from \`${loss.name}\`, or make \`${local.name}\` a \`.clone()\``, label, loss)
        }
    }

    /** Marks every view of a variable as lost. */
    private lose(state: Map<number, Loss>, local: Local, why: Loss["why"], span: Span, viewsOnly = why !== "moved"): Map<number, Loss> {
        const next = new Map(state)
        const owners = new Set(this.behind(local))
        for (const [view, sources] of this.sources) {
            if (view === local.id || next.has(view)) continue
            for (const id of sources) if (owners.has(id)) next.set(view, { why, span, name: this.owners.get(id)?.name ?? local.name })
        }
        if (!viewsOnly) next.set(local.id, { why, span, name: local.name })
        return next
    }

    // Two uses in one expression

    private mentions(e: IrExpression, calls: IrExpression[] = []): Mention[] {
        if (e.kind === "use") {
            const inner = this.indexes(e.place).flatMap((i) => this.mentions(i, calls))
            const root = rootOf(e.place)
            return root?.kind === "local" ? [...inner, { how: e.how, place: e.place, root: root.local, calls }] : inner
        }
        if (e.kind === "catch") return [...this.mentions(e.value, calls), ...("body" in e.other ? [] : this.mentions(e.other, calls))]
        if (e.kind === "clone" || e.kind === "isNull" || e.kind === "tag") {
            // These are done looking before anything else in the statement happens.
            return parts(e).flatMap((p) => this.mentions(p, calls)).map((m) => (m.how === "view" ? { ...m, how: "copy" } : m))
        }
        const holds = e.kind === "call" || e.kind === "extern" || e.kind === "builtin" || e.kind === "binary" || e.kind === "text"
        const inside = holds ? [...calls, e] : calls
        const callee = e.kind === "call" && typeof e.callee !== "string" ? this.mentions(e.callee, calls) : []
        // The first part of a joined text still waits when the last one is worked out.
        const together = joined(e)
        return [...callee, ...(together.length > 1 ? together : parts(e)).flatMap((p) => this.mentions(p, inside))]
    }

    private findConflicts(mentions: Mention[]): void {
        mentions.forEach((change, i) => {
            if (change.how !== "change" && change.how !== "move") return
            mentions.forEach((other, j) => {
                if (i === j || other.how === "copy" || !this.share(change.root, other.root)) return
                const together = change.calls.at(-1) === other.calls.at(-1) && change.calls.length > 0
                const waiting = j < i && other.calls.length > 0 && change.calls.includes(other.calls.at(-1)!)
                if (!together && !waiting) return
                // After a move, using the variable again already gives a clearer error.
                if (change.how === "move" && j > i) return
                if (together && apart(change.place, other.place)) return
                this.conflict(change.place.span, change.root.name)
            })
        })
    }

    private share(a: Local, b: Local): boolean {
        const owners = new Set(this.behind(a))
        for (const id of this.behind(b)) if (owners.has(id)) return true
        return false
    }

    private conflict(span: Span, name: string): void {
        this.add(diagnostic("L0306", `\`${name}\` is changed and used in the same step`, span, "split this into two statements, or store the value you need in a variable first"))
    }

    private report(code: Diagnostic["code"], message: string, span: Span, fix: string, label: string, loss: Loss): void {
        this.add(diagnostic(code, message, span, fix, [{ span: loss.span, label }]))
    }

    private add(d: Diagnostic): void {
        const key = `${d.code} ${d.span.file} ${d.span.start}`
        if (!this.found.has(key)) this.found.set(key, d)
    }
}

/** Whether a loop goes through a list that no variable holds. */
function isNameless(list: IrExpression): boolean {
    return list.kind === "use" && rootOf(list.place) === null
}

/** Stands for the variable that such a list would have. */
function heldBy(s: IrStatement & { kind: "each" }): Local {
    return { id: 1e9 + s.label.id, name: "", type: s.list.type, storage: "owner", span: s.list.span }
}

/** How many fields and positions a place goes through. */
function steps(place: IrExpression): number {
    if (!isPlace(place) || !("of" in place)) return 0
    return steps(place.of) + (place.kind === "field" || place.kind === "index" ? 1 : 0)
}

/** The expressions directly inside another, in the order they run. */
function parts(e: IrExpression): IrExpression[] {
    switch (e.kind) {
        case "object":
            return e.fields.map((f) => f.value)
        case "array":
            return e.items
        case "unary":
        case "convert":
        case "some":
        case "widen":
        case "clone":
        case "try":
            return [e.value]
        case "binary":
            return [e.left, e.right]
        case "text":
            return e.parts.filter((p) => typeof p !== "string")
        case "isNull":
        case "tag":
            return [e.of]
        case "call":
        case "extern":
        case "builtin":
            return e.arguments
        default:
            return []
    }
}

/** True for two different fields of the same object, reached only through fields. */
function apart(a: IrExpression, b: IrExpression): boolean {
    const path = (e: IrExpression): IrExpression[] => (isPlace(e) && "of" in e ? [...path(e.of), e] : [e])
    const [x, y] = [path(a), path(b)]
    for (let i = 1; i < Math.min(x.length, y.length); i++) {
        const [p, q] = [x[i]!, y[i]!]
        // The parts of a union share their memory.
        if (p.kind !== "field" || q.kind !== "field" || p.of.type.kind === "union") return false
        if (p.name !== q.name) return true
    }
    return false
}

function copy(state: State): State {
    return state === null ? null : new Map(state)
}

function without(state: Map<number, Loss>, id: number): Map<number, Loss> {
    const next = new Map(state)
    next.delete(id)
    return next
}

function meet(a: State, b: State): State {
    if (a === null) return b
    if (b === null) return a
    return new Map([...b, ...a])
}
