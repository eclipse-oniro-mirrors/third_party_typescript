// ATS variant smoke tests.
//
// Runs a fixed set of `.ats` / `.d.ats` fixtures through the ATS variant
// compiler in `built/local-ats/` and asserts the observable behavior that
// the source patches in `atsVariant.mjs` are supposed to provide:
//
//   1. `.ats` sources compile and emit `.js` (with cross-file imports).
//   2. `--declaration` emits `.d.ats` declaration files.
//   3. `.d.ats` declarations are consumed for type checking and real type
//      errors are reported (TS2322).
//   4. ETS syntax (struct declarations) parses in `.ats` files.
//   5. (Guard) the regular compiler in `built/local/` still rejects `.ats`
//      inputs with TS6054, proving the variant did not leak into it.
//
// The variant is built on demand when missing. Fixtures are written to a
// temp directory that is kept on failure to aid debugging.

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const atsTsc = path.join(repoRoot, "built/local-ats/tsc.js");
const regularTsc = path.join(repoRoot, "built/local/tsc.js");

const fixtures = {
    "hello.ats": `interface Person { name: string; age: number; }

function greet(p: Person): string {
    return \`Hello, \${p.name}!\`;
}

const person: Person = { name: "ArkTS", age: 5 };
console.log(greet(person));
`,
    "lib.ats": `export function add(a: number, b: number): number { return a + b; }
`,
    "main.ats": `import { add } from "./lib";
const sum: number = add(1, 2);
console.log(sum);
`,
    "decl.d.ats": `export declare function multiply(a: number, b: number): number;
`,
    "useDecl.ats": `import { multiply } from "./decl";
const product: string = multiply(2, 3);
`,
    "struct.ats": `struct MyComponent {
    message: string = "hi";
    build() { console.log(this.message); }
}
`,
};

function runTsc(tscPath, args, cwd) {
    const res = spawnSync(process.execPath, [tscPath, ...args], { cwd, encoding: "utf-8" });
    return { status: res.status, output: (res.stdout || "") + (res.stderr || "") };
}

function record(results, name, pass, detail) {
    results.push({ name, pass, detail });
    console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function main() {
    if (!fs.existsSync(atsTsc)) {
        console.log("ATS variant compiler not found; building it first via `npm run build:compiler:ats`...");
        const build = spawnSync("npm", ["run", "build:compiler:ats"], { cwd: repoRoot, stdio: "inherit", shell: true });
        if (build.status !== 0) {
            console.error("Failed to build the ATS variant compiler.");
            process.exitCode = 1;
            return;
        }
    }

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "ats-smoke-"));
    for (const [name, text] of Object.entries(fixtures)) {
        fs.writeFileSync(path.join(workDir, name), text);
    }

    const results = [];

    // 1. Compile + emit + cross-file module resolution.
    {
        const outDir = path.join(workDir, "out");
        const { status, output } = runTsc(atsTsc, ["--outDir", "out", "hello.ats", "lib.ats", "main.ats"], workDir);
        const emitted = ["hello.js", "lib.js", "main.js"].every(f => fs.existsSync(path.join(outDir, f)));
        record(results, "compile & emit & module resolution",
            status === 0 && emitted,
            status === 0 && emitted ? `emitted ${["hello", "lib", "main"].map(f => f + ".js").join(", ")}` : output.split("\n")[0]);
    }

    // 2. Declaration emit produces .d.ats.
    {
        const outDir = path.join(workDir, "declOut");
        const { status, output } = runTsc(atsTsc, ["--declaration", "--emitDeclarationOnly", "--outDir", "declOut", "hello.ats", "lib.ats"], workDir);
        const emitted = ["hello.d.ats", "lib.d.ats"].every(f => fs.existsSync(path.join(outDir, f)));
        record(results, "declaration emit (.d.ats)",
            status === 0 && emitted,
            status === 0 && emitted ? "emitted hello.d.ats, lib.d.ats" : output.split("\n")[0]);
    }

    // 3. Type checking through .d.ats imports reports real errors.
    {
        const { status, output } = runTsc(atsTsc, ["--noEmit", "useDecl.ats"], workDir);
        const reported = output.includes("TS2322");
        record(results, "type check via .d.ats import (TS2322)",
            status !== 0 && reported,
            reported ? output.split("\n").find(l => l.includes("TS2322")) : `expected a type error, got exit=${status}`);
    }

    // 4. ETS syntax (struct) is accepted in .ats files.
    {
        const { status, output } = runTsc(atsTsc, ["--noEmit", "struct.ats"], workDir);
        record(results, "ETS struct syntax in .ats",
            status === 0 && !output.includes("error"),
            status === 0 ? "parsed without diagnostics" : output.split("\n")[0]);
    }

    // 5. Guard: the regular compiler must still reject .ats inputs.
    if (fs.existsSync(regularTsc)) {
        const { output } = runTsc(regularTsc, ["--noEmit", "hello.ats"], workDir);
        const rejected = output.includes("TS6054");
        record(results, "regular compiler still rejects .ats (TS6054)",
            rejected,
            rejected ? "regular build unaffected" : "regular compiler unexpectedly accepted .ats!");
    }
    else {
        console.log("SKIP regular compiler guard — built/local/tsc.js not found (run `npm run build:compiler` first).");
    }

    // 6. Library API: createSourceFile maps .ats to ScriptKind.ETS and
    //    createProgram resolves cross-file .ats imports and .d.ats
    //    declarations (migration tooling consumes the compiler this way).
    if (fs.existsSync(path.join(repoRoot, "built/local-ats/typescript.js"))) {
        const { createRequire } = await import("node:module");
        const requireFromSmoke = createRequire(import.meta.url);
        const ts = requireFromSmoke(path.join(repoRoot, "built/local-ats/typescript.js"));
        const sf = ts.createSourceFile("probe.ats", "struct C { build() {} }", ts.ScriptTarget.Latest, /*setParentNodes*/ true);
        const kindOk = sf.scriptKind === ts.ScriptKind.ETS;
        const outDir = path.join(workDir, "apiOut");
        fs.mkdirSync(outDir, { recursive: true });
        fs.writeFileSync(path.join(outDir, "lib.ats"), "export function add(a: number, b: number): number { return a + b; }");
        fs.writeFileSync(path.join(outDir, "decl.d.ats"), "export declare function mul(a: number, b: number): number;");
        fs.writeFileSync(path.join(outDir, "main.ats"), "import { add } from './lib';\nimport { mul } from './decl';\nconst s: string = add(1, 2);");
        const program = ts.createProgram([path.join(outDir, "main.ats")], { noEmit: true, strict: true });
        const diags = ts.getPreEmitDiagnostics(program);
        const hasMain = !!program.getSourceFile(path.join(outDir, "main.ats"));
        const typeError = diags.some(d => d.code === 2322);
        record(results, "library API (createSourceFile + createProgram)",
            kindOk && hasMain && typeError,
            kindOk && hasMain && typeError
                ? `.ats -> ScriptKind.ETS, cross-file .ats/.d.ats resolved, TS2322 reported`
                : `scriptKind=${sf.scriptKind}, main=${hasMain}, 2322=${typeError}`);
    }
    else {
        console.log("SKIP library API check — built/local-ats/typescript.js not found (run `npm run build:typescript:ats` first).");
    }

    // 7. Installable tarball: pack the variant and verify it installs as
    //    `ohos-typescript` with a working compiler API.
    {
        const pack = spawnSync("npm", ["run", "pack:ats"], { cwd: repoRoot, encoding: "utf-8", shell: true });
        const tarball = path.join(repoRoot, "built/ohos-typescript-ats.tgz");
        if (pack.status === 0 && fs.existsSync(tarball)) {
            const installDir = fs.mkdtempSync(path.join(os.tmpdir(), "ats-pack-"));
            spawnSync("npm", ["init", "-y"], { cwd: installDir, encoding: "utf-8", shell: true, stdio: "ignore" });
            const install = spawnSync("npm", ["install", "--no-audit", "--no-fund", tarball], { cwd: installDir, encoding: "utf-8", shell: true });
            if (install.status !== 0) {
                record(results, "installable tgz (ohos-typescript)", false, install.stderr.split("\n")[0]);
            }
            else {
                const probe = spawnSync(process.execPath, ["-e", `
const ts = require("ohos-typescript");
const sf = ts.createSourceFile("probe.ats", "struct C { build() {} }", ts.ScriptTarget.Latest, true);
if (sf.scriptKind !== ts.ScriptKind.ETS) process.exit(2);
`], { cwd: installDir, encoding: "utf-8" });
                record(results, "installable tgz (ohos-typescript)",
                    probe.status === 0,
                    probe.status === 0 ? `installed from tarball, require("ohos-typescript") works, .ats -> ScriptKind.ETS` : (probe.stderr || probe.stdout).split("\n")[0]);
            }
        }
        else {
            record(results, "installable tgz (ohos-typescript)", false, (pack.stderr || "`npm run pack:ats` failed").split("\n")[0]);
        }
    }

    const failed = results.filter(r => !r.pass);
    if (failed.length > 0) {
        console.error(`\nATS smoke failed (${failed.length}/${results.length} checks). Fixtures kept at ${workDir}`);
        process.exitCode = 1;
    }
    else {
        console.log(`\nATS smoke passed (${results.length} checks).`);
    }
}

await main();
