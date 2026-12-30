#!/usr/bin/env bun
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, extname, join, resolve } from "node:path"
import { analyze, compile, type ReadFile } from "../compiler/compile"
import { explanations, type Code } from "../diagnostics/codes"
import { formatDiagnostic, toJson } from "../diagnostics/format"
import type { RustOptions } from "../backend/rust/emit"
import { format } from "../format/format"
import { version } from "../../package.json"
import { doctor } from "./doctor"
import { buildRust, type Mode } from "./rustc"

const help = `loha: reads like TypeScript, runs as a fast native program

  loha run <file> [values]     build and run, stopping if a whole number grows too big
  loha build <file>            build a program
      --release                make it as fast as possible
      --checked                with --release, keep the whole-number checks
      --rust                   write the Rust code instead of a program
      -o <path>                where to put the result
      -L <folder>              where to look for C libraries
  loha test <file>             run its tests, and try its promises with many inputs
  loha check <file> [--json]   look for errors only
  loha fmt <files, folders>    give the code the one Loha style
      --check                  only name the files that do not have it
      -                        read the code from the input and print the result
  loha explain <code>          explain an error, such as L0403
  loha doctor                  check that this computer has what Loha needs
  loha --version               show which Loha this is`

function main(args: string[]): number | Promise<number> {
    const [command, ...rest] = args
    switch (command) {
        case "run":
            return run(rest)
        case "build":
            return build(rest)
        case "test":
            return test(rest)
        case "check":
            return check(rest)
        case "explain":
            return explain(rest[0])
        case "fmt":
            return fmt(rest)
        case "doctor":
            return doctor(version)
        case "--version":
        case "-V":
        case "version":
            console.log(`loha ${version}`)
            return 0
        case undefined:
        case "help":
        case "--help":
        case "-h":
            console.log(help)
            return 0
        default:
            return fail(`there is no command \`${command}\`\n\n${help}`)
    }
}

async function run(args: string[]): Promise<number> {
    const [file, ...values] = args
    if (file === undefined || file.startsWith("-")) return fail("write the file to run, as in `loha run main.loha`")
    const program = await make(file, "run", { checked: true })
    return program === null ? 1 : start(program, values)
}

async function test(args: string[]): Promise<number> {
    const [file] = args
    if (file === undefined || args.length !== 1) return fail("write the file to test, as in `loha test main.loha`")
    const program = await make(file, "test", { checked: true, test: true })
    return program === null ? 1 : start(program, [])
}

function start(program: string, values: string[]): number {
    return Bun.spawnSync([program, ...values], { stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exitCode ?? 1
}

async function build(args: string[]): Promise<number> {
    let file: string | null = null
    let output: string | null = null
    const options = new Set<string>()
    const libraries: string[] = []
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!
        if (arg === "-o") {
            output = args[++i] ?? null
            if (output === null) return fail("write a path after `-o`")
        } else if (arg === "-L") {
            const folder = args[++i]
            if (folder === undefined) return fail("write a folder after `-L`")
            libraries.push("-L", `native=${folder}`)
        } else if (["--release", "--checked", "--rust"].includes(arg)) options.add(arg)
        else if (arg.startsWith("-")) return fail(`\`loha build\` has no option \`${arg}\``)
        else if (file === null) file = arg
        else return fail("build one file at a time")
    }
    if (file === null) return fail("write the file to build, as in `loha build main.loha`")

    const release = options.has("--release")
    const checked = !release || options.has("--checked")
    const name = basename(file, ".loha")
    const toFile = !options.has("--rust")
    // Windows only starts a program by its name when that ends in .exe.
    const end = process.platform === "win32" ? ".exe" : ""
    const target = output === null ? (toFile ? `${name}${end}` : null) : toFile && extname(output) === "" && !isFolder(output) ? `${output}${end}` : output
    const made = toRust(file, { checked })
    if (made === null) return 1
    if (target === null) {
        console.log(made.rust)
        return 0
    }
    if (isFolder(target)) return fail(`\`${target}\` is a folder, so write a file name after \`-o\``)
    // Nobody can get back source code that a program was written over.
    const lost = made.sources.find((source) => isSameFile(source, target))
    if (lost !== undefined) return fail(`this would replace your source file \`${lost}\`. Choose another name with \`-o\``)
    const program = toFile ? await toProgram(made.rust, file, release ? "release" : "run", libraries) : null
    if (toFile && program === null) return 1
    try {
        mkdirSync(dirname(resolve(target)), { recursive: true })
        if (program === null) writeFileSync(target, made.rust)
        else copyFileSync(program, target)
    } catch (error) {
        const busy = ["EBUSY", "EPERM", "ETXTBSY"].includes((error as NodeJS.ErrnoException).code ?? "")
        return fail(`cannot write \`${target}\`${busy ? ". If it is still running, stop it first" : ""}`)
    }
    if (toFile) console.log(`built ${target}`)
    return 0
}

function isFolder(path: string): boolean {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false
}

function isSameFile(a: string, b: string): boolean {
    const [x, y] = [a, b].map((path) => statSync(path, { throwIfNoEntry: false, bigint: true }))
    return x !== undefined && y !== undefined && x.dev === y.dev && x.ino === y.ino
}

function check(args: string[]): number {
    const file = args.find((a) => !a.startsWith("-"))
    const wrong = args.find((a) => a.startsWith("-") && a !== "--json")
    if (wrong !== undefined) return fail(`\`loha check\` has no option \`${wrong}\``)
    if (file === undefined) return fail("write the file to check, as in `loha check main.loha`")
    if (args.filter((a) => !a.startsWith("-")).length > 1) return fail("check one file at a time. The files it imports are checked too")
    if (!canRead(file)) return 1
    const { diagnostics, sources } = analyze(portable(file), reader(file))
    if (args.includes("--json")) console.log(JSON.stringify(toJson(diagnostics), null, 2))
    else for (const d of diagnostics) console.error(`${formatDiagnostic(d, sources)}\n`)
    return diagnostics.length === 0 ? 0 : 1
}

async function fmt(args: string[]): Promise<number> {
    const onlyCheck = args.includes("--check")
    const paths = args.filter((a) => a !== "--check")
    const wrong = paths.find((a) => a.startsWith("-") && a !== "-")
    if (wrong !== undefined) return fail(`\`loha fmt\` has no option \`${wrong}\``)
    if (paths.length === 0) return fail("write the files or folders to format, as in `loha fmt .`")
    if (paths.includes("-")) {
        if (args.length > 1) return fail("`-` reads the code from the input, so nothing else can go with it")
        const result = styled(await Bun.stdin.text(), "input")
        if (result === null) return 1
        process.stdout.write(result)
        return 0
    }

    const files = new Set<string>()
    for (const path of paths) {
        if (isFolder(path)) for (const file of filesIn(path)) files.add(file)
        else if (canRead(path)) files.add(portable(path))
        else return 1
    }
    let failed = false
    for (const file of files) {
        const source = readFileSync(file, "utf8")
        const result = styled(source, file)
        if (result === null) failed = true
        if (result === null || result === source) continue
        console.log(onlyCheck ? file : `formatted ${file}`)
        if (onlyCheck) failed = true
        else {
            try {
                writeFileSync(file, result)
            } catch {
                failed = true
                fail(`cannot write \`${file}\``)
            }
        }
    }
    return failed ? 1 : 0
}

/** The code in the Loha style, or null after showing its mistakes. */
function styled(source: string, file: string): string | null {
    const result = format(source, file)
    if (result.ok) return result.text
    for (const d of result.diagnostics) console.error(`${formatDiagnostic(d, new Map([[file, source]]))}\n`)
    return null
}

/** Every Loha file in a folder. Leaves out hidden folders and packages of other tools. */
function filesIn(folder: string): string[] {
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
        const path = portable(join(folder, entry.name))
        if (entry.isDirectory()) return entry.name.startsWith(".") || entry.name === "node_modules" ? [] : filesIn(path)
        return entry.isFile() && entry.name.endsWith(".loha") ? [path] : []
    }).toSorted()
}

function explain(code: string | undefined): number {
    const key = code?.toUpperCase()
    if (key === undefined || !Object.hasOwn(explanations, key)) {
        return fail(code === undefined ? "write a code, as in `loha explain L0403`" : `there is no error \`${code}\``)
    }
    const e = explanations[key as Code]
    const example = (title: string, text: string | null) =>
        text === null ? "" : `\n\n${title}:\n\n${text.split("\n").map((l) => `    ${l}`).join("\n")}`
    console.log(`${key}: ${e.title}\n\n${e.why}${example("Wrong", e.bad)}${example("Right", e.good)}`)
    return 0
}

async function make(file: string, mode: Mode, options: RustOptions, extra: string[] = []): Promise<string | null> {
    const made = toRust(file, options)
    return made === null ? null : toProgram(made.rust, file, mode, extra)
}

async function toProgram(rust: string, file: string, mode: Mode, extra: string[]): Promise<string | null> {
    // Builds are kept apart by location, so two files named main.loha do not collide.
    const folder = join(dirname(resolve(file)), ".loha-build")
    const result = await buildRust(rust, file, mode, folder, extra)
    if (result.ok) return result.program
    console.error(result.error)
    return null
}

function toRust(file: string, options: RustOptions): { rust: string; sources: string[] } | null {
    if (!canRead(file)) return null
    const { rust, diagnostics, sources } = compile(portable(file), reader(file), options)
    for (const d of diagnostics) console.error(`${formatDiagnostic(d, sources)}\n`)
    return rust === null ? null : { rust, sources: [...sources.keys()] }
}

const read: ReadFile = (path) => {
    try {
        return readFileSync(path, "utf8")
    } catch {
        return null
    }
}

/**
 * Reads the files of a program. Windows and macOS find `Shapes.loha` for
 * `./shapes`, but Linux does not, and it would count as two files.
 */
function reader(start: string): ReadFile {
    const given = portable(start).split("/").slice(0, -1).filter((p) => p !== ".")
    return (path) => {
        const parts = path.split("/")
        // The folders that the user typed may be written in any way.
        let known = 0
        while (known < given.length && parts[known] === given[known]) known++
        const typed = resolve(path) === resolve(start)
        for (let i = known; i < parts.length && !typed; i++) {
            if (parts[i] === ".." || parts[i] === "") continue
            try {
                if (!readdirSync(parts.slice(0, i).join("/") || (path.startsWith("/") ? "/" : ".")).includes(parts[i]!)) return null
            } catch {
                return null
            }
        }
        return read(path)
    }
}

function canRead(file: string): boolean {
    if (read(file) !== null) return true
    fail(`cannot read \`${portable(file)}\``)
    return false
}

function portable(path: string): string {
    return path.replaceAll("\\", "/")
}

function fail(message: string): number {
    console.error(`loha: ${message}`)
    return 1
}

try {
    process.exitCode = await main(process.argv.slice(2))
} catch (error) {
    const { message, stack } = error as Error
    process.exitCode = fail(`something went wrong inside Loha: ${message}\nThis is a bug in Loha, not in your code. Please report it with this text:\n${stack ?? ""}`)
}
