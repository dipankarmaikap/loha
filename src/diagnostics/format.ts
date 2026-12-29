import { explanations } from "./codes"
import type { Diagnostic } from "./diagnostic"
import type { Span } from "./span"

/** The text a person sees. `sources` has the text of each file. */
export function formatDiagnostic(d: Diagnostic, sources: ReadonlyMap<string, string>): string {
    const row = (span: Span) => ({
        place: `${span.file}:${span.line}`,
        code: ((sources.get(span.file) ?? "").split(/\r?\n/)[span.line - 1] ?? "").replace(/\t/g, " "),
    })
    const main = row(d.span)
    const others = d.related.map((r) => ({ ...row(r.span), label: r.label }))
    const width = Math.max(main.place.length, ...others.map((o) => o.place.length)) + 3

    const indent = main.code.length - main.code.trimStart().length
    const lead = Math.max(0, d.span.column - 1 - indent)
    const room = Math.max(1, main.code.length - (d.span.column - 1))
    const marks = "^".repeat(Math.max(1, Math.min(d.span.end - d.span.start, room)))

    const out = [`error ${d.code}: ${d.message}`]
    out.push(`  ${main.place.padEnd(width)}${main.code.trim()}`)
    out.push(`  ${" ".repeat(width + lead)}${marks}`)
    for (const o of others) out.push(`  ${o.place.padEnd(width)}${o.code.trim()}      <- ${o.label}`)
    if (d.fix !== null) out.push(`  fix: ${d.fix}`)
    out.push(`  learn more: loha explain ${d.code}`)
    return out.join("\n")
}

/** The same content for tools and AI agents. */
export function toJson(diagnostics: Diagnostic[]): object {
    return {
        ok: diagnostics.length === 0,
        errors: diagnostics.map((d) => ({
            code: d.code,
            message: d.message,
            why: explanations[d.code].why,
            fix: d.fix,
            file: d.span.file,
            line: d.span.line,
            column: d.span.column,
            start: d.span.start,
            end: d.span.end,
            related: d.related.map((r) => ({
                file: r.span.file,
                line: r.span.line,
                column: r.span.column,
                label: r.label,
            })),
        })),
    }
}
