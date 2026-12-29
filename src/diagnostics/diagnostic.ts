import type { Code } from "./codes"
import type { Span } from "./span"

/** One problem in a program. Every error a user can see goes through this type. */
export interface Diagnostic {
    code: Code
    message: string
    span: Span
    /** Other places that explain the problem, such as where a name was declared. */
    related: { span: Span; label: string }[]
    fix: string | null
}

export function diagnostic(
    code: Code,
    message: string,
    span: Span,
    fix: string | null = null,
    related: Diagnostic["related"] = [],
): Diagnostic {
    return { code, message, span, related, fix }
}
