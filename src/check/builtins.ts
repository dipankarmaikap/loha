/** What Loha provides without an import. The Rust side has a function with the same name. */
import {
    arrayOf, BOOLEAN, BYTE, FLOAT, INT, isFree, nullable, STRING, VOID,
    type ObjectType, type Type,
} from "../ir/types"
import type { Mode } from "../syntax/ast"

export interface Signature {
    parameters: { mode: Mode; type: Type }[]
    /** How many parameters at the end can be left out. */
    optional?: number
    result: Type
    throws?: Type
}

const text = (t: string): Type => ({ kind: "choice", texts: [t], name: null })
const errorType = (id: number, name: string, kind: string, fields: string[]): ObjectType => ({
    kind: "object", id, name, span: null, recursive: false, shared: false,
    fields: [{ name: "kind", type: text(kind) }, ...fields.map((f) => ({ name: f, type: STRING }))],
})

export const FILE_ERROR = errorType(1, "FileError", "file", ["path", "message"])
export const PARSE_ERROR = errorType(2, "ParseError", "parse", ["text"])
export const NETWORK_ERROR = errorType(3, "NetworkError", "network", ["message"])
/** What `runProgram` gives back. */
export const PROGRAM_RESULT: ObjectType = {
    kind: "object", id: 4, name: "ProgramResult", span: null, recursive: false, shared: false,
    fields: [{ name: "code", type: INT }, { name: "output", type: STRING }, { name: "errors", type: STRING }],
}
export const FIRST_FREE_ID = 10
const SERVER: Type = { kind: "handle", name: "Server" }
const CONNECTION: Type = { kind: "handle", name: "Connection" }

export const builtInTypes: ReadonlyMap<string, Type> = new Map<string, Type>([
    ["FileError", FILE_ERROR],
    ["ParseError", PARSE_ERROR],
    ["NetworkError", NETWORK_ERROR],
    ["ProgramResult", PROGRAM_RESULT],
    ["Server", SERVER],
    ["Connection", CONNECTION],
])

const read = (...types: Type[]) => types.map((type) => ({ mode: "read" as const, type }))
const own = (type: Type) => ({ mode: "own" as const, type })
const bytes = arrayOf(BYTE)

export const functions: ReadonlyMap<string, Signature> = new Map<string, Signature>([
    ["readFile", { parameters: read(STRING), result: STRING, throws: FILE_ERROR }],
    ["readBytes", { parameters: read(STRING), result: bytes, throws: FILE_ERROR }],
    ["writeFile", { parameters: read(STRING, STRING), result: VOID, throws: FILE_ERROR }],
    ["writeBytes", { parameters: read(STRING, bytes), result: VOID, throws: FILE_ERROR }],
    ["appendFile", { parameters: read(STRING, STRING), result: VOID, throws: FILE_ERROR }],
    ["deleteFile", { parameters: read(STRING), result: VOID, throws: FILE_ERROR }],
    ["renameFile", { parameters: read(STRING, STRING), result: VOID, throws: FILE_ERROR }],
    ["replaceFile", { parameters: read(STRING, STRING), result: VOID, throws: FILE_ERROR }],
    ["makeFolder", { parameters: read(STRING), result: VOID, throws: FILE_ERROR }],
    ["deleteFolder", { parameters: read(STRING), result: VOID, throws: FILE_ERROR }],
    ["runProgram", { parameters: read(STRING, arrayOf(STRING), STRING), result: PROGRAM_RESULT, throws: FILE_ERROR }],
    ["environment", { parameters: read(STRING), result: nullable(STRING) }],
    ["listFolder", { parameters: read(STRING), result: arrayOf(STRING), throws: FILE_ERROR }],
    ["isFile", { parameters: read(STRING), result: BOOLEAN }],
    ["isFolder", { parameters: read(STRING), result: BOOLEAN }],
    ["readLine", { parameters: [], result: nullable(STRING) }],
    ["programArguments", { parameters: [], result: arrayOf(STRING) }],
    ["printError", { parameters: read(STRING), result: VOID }],
    ["write", { parameters: read(STRING), result: VOID }],
    ["exit", { parameters: read(INT), result: VOID }],
    ["now", { parameters: [], result: INT }],
    ["clock", { parameters: [], result: FLOAT }],
    ["sleep", { parameters: read(INT), result: VOID }],
    ["parseInt", { parameters: read(STRING), result: INT, throws: PARSE_ERROR }],
    ["parseFloat", { parameters: read(STRING), result: FLOAT, throws: PARSE_ERROR }],
    ["textFromBytes", { parameters: read(bytes), result: nullable(STRING) }],
    ["listen", { parameters: read(STRING, INT), result: SERVER, throws: NETWORK_ERROR }],
    ["accept", { parameters: read(SERVER), result: CONNECTION, throws: NETWORK_ERROR }],
    ["connect", { parameters: read(STRING, INT), result: CONNECTION, throws: NETWORK_ERROR }],
    ["setTimeLimit", { parameters: read(CONNECTION, INT), result: VOID, throws: NETWORK_ERROR }],
    ["watch", { parameters: read(CONNECTION, INT), result: VOID, throws: NETWORK_ERROR }],
    ["watchServer", { parameters: read(SERVER, INT), result: VOID, throws: NETWORK_ERROR }],
    ["waitReady", { parameters: read(INT), result: nullable(INT) }],
    ["receive", { parameters: read(CONNECTION, INT), result: bytes, throws: NETWORK_ERROR }],
    ["send", { parameters: read(CONNECTION, STRING), result: VOID, throws: NETWORK_ERROR }],
    ["sendBytes", { parameters: read(CONNECTION, bytes), result: VOID, throws: NETWORK_ERROR }],
])

/** Built-in functions whose types depend on what they are given. The checker handles each one. */
export const specialFunctions = ["print", "range", "sort", "swap", "take", "filled", "assert", "pointerTo", "load", "store", "offset", "nullPointer"]

const oneFloat: Signature = { parameters: read(FLOAT), result: FLOAT }
/** `Math.name(...)`. `abs`, `min` and `max` also work on whole numbers. */
export const math: ReadonlyMap<string, Signature> = new Map<string, Signature>([
    ...["sqrt", "sin", "cos", "tan", "asin", "acos", "atan", "exp", "log", "log2", "log10", "floor", "ceil", "round", "trunc"].map(
        (n): [string, Signature] => [n, oneFloat],
    ),
    ["atan2", { parameters: read(FLOAT, FLOAT), result: FLOAT }],
    ["pow", { parameters: read(FLOAT, FLOAT), result: FLOAT }],
    ["random", { parameters: [], result: FLOAT }],
])

export type Method = Signature & { changes: boolean }

const look = (parameters: Signature["parameters"], result: Type, optional = 0): Method => ({ parameters, result, optional, changes: false })
const change = (parameters: Signature["parameters"], result: Type): Method => ({ parameters, result, changes: true })

export function methodsOf(type: Type): Record<string, Method> {
    switch (type.kind) {
        case "string":
            return {
                slice: look(read(INT, INT), STRING, 1),
                indexOf: look(read(STRING, INT), nullable(INT), 1),
                includes: look(read(STRING), BOOLEAN),
                startsWith: look(read(STRING), BOOLEAN),
                endsWith: look(read(STRING), BOOLEAN),
                split: look(read(STRING), arrayOf(STRING)),
                trim: look([], STRING),
                toUpperCase: look([], STRING),
                toLowerCase: look([], STRING),
                replaceAll: look(read(STRING, STRING), STRING),
                repeat: look(read(INT), STRING),
                padStart: look(read(INT, STRING), STRING, 1),
                padEnd: look(read(INT, STRING), STRING, 1),
                characters: look([], arrayOf(STRING)),
                bytes: look([], bytes),
            }
        case "array": {
            const item = type.item
            return {
                push: change([own(item)], VOID),
                pop: change([], nullable(item)),
                insert: change([...read(INT), own(item)], VOID),
                remove: change(read(INT), item),
                append: change([own(type)], VOID),
                clear: change([], VOID),
                reverse: change([], VOID),
                slice: look(read(INT, INT), type, 1),
                ...(isFree(item) && item.kind !== "function" && item.kind !== "nullable"
                    ? { includes: look(read(item), BOOLEAN), indexOf: look(read(item), nullable(INT)) }
                    : {}),
                ...(item.kind === "string" ? { join: look(read(STRING), STRING) } : {}),
            }
        }
        case "map":
            return {
                has: look(read(type.key), BOOLEAN),
                keys: look([], arrayOf(type.key)),
                set: change([...read(type.key), own(type.value)], VOID),
                delete: change(read(type.key), BOOLEAN),
                take: change(read(type.key), nullable(type.value)),
                clear: change([], VOID),
            }
        default:
            return {}
    }
}
