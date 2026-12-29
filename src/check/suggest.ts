/** The closest known name, if one is close enough to be a likely typo. */
export function closest(name: string, known: Iterable<string>): string | null {
    let best: string | null = null
    let bestDistance = Math.max(1, Math.floor(name.length / 3)) + 1
    for (const candidate of known) {
        const d = distance(name.toLowerCase(), candidate.toLowerCase())
        if (d < bestDistance) {
            best = candidate
            bestDistance = d
        }
    }
    return best
}

function distance(a: string, b: string): number {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
        const next = [i]
        for (let j = 1; j <= b.length; j++) {
            next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)))
        }
        row = next
    }
    return row[b.length]!
}
