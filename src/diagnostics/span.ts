/** A piece of source text. `line` and `column` start at 1 and describe `start`. */
export interface Span {
    file: string
    start: number
    end: number
    line: number
    column: number
}

export function join(first: Span, last: Span): Span {
    return { ...first, end: Math.max(first.end, last.end) }
}
