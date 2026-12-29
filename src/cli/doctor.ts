import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { compile } from "../compiler/compile"
import { buildRust } from "./rustc"

const windows = process.platform === "win32"
const mac = process.platform === "darwin"

const getRust = windows
    ? "download and run rustup-init.exe from https://rustup.rs, then open a new terminal"
    : "follow https://rustup.rs, then open a new terminal"

const getLinker = windows
    ? 'install "Desktop development with C++" with the Build Tools from\n       https://visualstudio.microsoft.com/visual-cpp-build-tools/'
    : mac
      ? "run `xcode-select --install`"
      : "install a C compiler: `sudo apt install build-essential` on Ubuntu and Debian,\n       `sudo dnf install gcc` on Fedora, `sudo pacman -S base-devel` on Arch"

/** Checks what Loha needs on this computer, by building and running a real program. */
export async function doctor(version: string): Promise<number> {
    const good = (text: string) => console.log(`ok     ${text}`)
    const bad = (text: string, fix: string) => {
        console.log(`wrong  ${text}\n  fix: ${fix}\n\nRun \`loha doctor\` again afterwards.`)
        return 1
    }
    good(`Loha ${version} for ${process.platform} ${process.arch}`)

    const rust = rustVersion()
    if (rust === null) return bad("the Rust compiler `rustc` was not found", getRust)
    good(rust)

    const folder = mkdtempSync(join(tmpdir(), "loha doctor "))
    try {
        const source = 'function main(): void { print("works"); }'
        const { rust: code } = compile("doctor.loha", (path) => (path === "doctor.loha" ? source : null), { checked: true })
        const built = await buildRust(code!, "doctor.loha", "run", folder)
        if (!built.ok && built.problem === "linker") return bad("Rust is installed, but not the linker that it needs", getLinker)
        if (!built.ok) return bad(`a small program could not be built\n${built.error}`, "update Rust with `rustup update`")
        const result = Bun.spawnSync([built.program], { stdout: "pipe", stderr: "pipe" })
        if (result.exitCode !== 0 || result.stdout.toString().trim() !== "works") {
            return bad("a small program was built, but it did not run", "check whether a virus scanner stops new programs")
        }
        good("a small program was built, and it ran")
    } finally {
        try {
            rmSync(folder, { recursive: true, force: true })
        } catch {
            // Windows may hold on to a program that has just ended. The system cleans this folder up.
        }
    }
    console.log("\nEverything Loha needs is here.")
    return 0
}

function rustVersion(): string | null {
    try {
        const result = Bun.spawnSync(["rustc", "--version"], { stdout: "pipe", stderr: "ignore" })
        return result.exitCode === 0 ? result.stdout.toString().trim() : null
    } catch {
        return null
    }
}
