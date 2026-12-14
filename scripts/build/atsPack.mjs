// Packs the ATS variant into an installable npm tarball.
//
// Assembles a staging package under `built/ats-package/` with the layout
// expected by the migration tooling and BUILD.gn consumers:
//
//     package.json          name stays `ohos-typescript` so consumers keep
//                           using `require("ohos-typescript")`; the version
//                           gets an `-ats` suffix to distinguish the variant.
//     bin/tsc               CLI shim over `lib/tsc.js`.
//     lib/tsc.js            ATS variant command-line compiler.
//     lib/typescript.js     ATS variant compiler API (createSourceFile,
//                           createProgram, TypeChecker, module resolution).
//     lib/typescript.d.ts   Declarations matching the variant runtime
//                           (includes Extension.Ats/Dats).
//     lib/lib.*.d.ts        Default libraries.
//     lib/<locale>/...      Localized diagnostics.
//
// The tarball is emitted to a stable path (`built/ohos-typescript-ats.tgz`)
// for consumption by install scripts and GN targets; the versioned name
// produced by `npm pack` is kept alongside it.
//
// npm 6 compatibility (CI baseline Node.js 14.21.1 / npm 6.14.17):
// - `npm pack` runs in the staging directory without --pack-destination
//   (unsupported by npm 6) and the tarball is copied to `built/` afterwards.
// - When the current runtime lacks the performance globals, build
//   subprocesses get scripts/build/nodePerformanceShim.cjs preloaded via
//   NODE_OPTIONS (the LKG compiler reads them at module scope).
//
// The variant bundles are built on demand when missing.

import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const variantDir = path.join(repoRoot, "built/local-ats");
const stagingDir = path.join(repoRoot, "built/ats-package");
const stableTarball = path.join(repoRoot, "built/ohos-typescript-ats.tgz");

function buildEnvWithPerformanceShim() {
    // Node 14 does not expose performance/PerformanceObserver as globals
    // (they landed in Node 16); the LKG compiler needs them at module scope.
    if (typeof globalThis.performance !== "undefined" && typeof globalThis.PerformanceObserver !== "undefined") {
        return process.env;
    }
    const shimPath = path.join(repoRoot, "scripts", "build", "nodePerformanceShim.cjs");
    const flag = `--require=${shimPath}`;
    const env = { ...process.env };
    env.NODE_OPTIONS = env.NODE_OPTIONS ? `${env.NODE_OPTIONS} ${flag}` : flag;
    console.log(`Node runtime lacks performance globals; preloading shim for build subprocesses: ${shimPath}`);
    return env;
}

function ensureVariantBuilt() {
    // Always rebuild: the bundles are cheap when up to date (esbuild +
    // needsUpdate-cached tsc steps, a few seconds) and this guarantees the
    // tarball never contains stale compiler outputs after source or patch
    // changes. Missing bundles are simply the cold-start case.
    console.log("Building ATS variant outputs (tsc-ats + typescript-ats)...");
    const env = buildEnvWithPerformanceShim();
    for (const script of ["build:compiler:ats", "build:typescript:ats"]) {
        const res = spawnSync("npm", ["run", script], { cwd: repoRoot, stdio: "inherit", shell: true, env });
        if (res.status !== 0) {
            console.error(`Failed to run \`npm run ${script}\`.`);
            process.exit(1);
        }
    }
}

async function stage() {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    const libDir = path.join(stagingDir, "lib");
    const binDir = path.join(stagingDir, "bin");
    fs.mkdirSync(libDir, { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });

    // Variant bundles + declarations + default libraries + localized diagnostics.
    const variantFiles = await fs.promises.readdir(variantDir);
    for (const file of variantFiles) {
        const src = path.join(variantDir, file);
        if ((await fs.promises.stat(src)).isDirectory()) {
            continue;
        }
        if (/^lib.*\.d\.ts$/.test(file) || ["tsc.js", "typescript.js", "typescript.d.ts"].includes(file)) {
            await fs.promises.copyFile(src, path.join(libDir, file));
        }
    }
    for (const entry of variantFiles) {
        const src = path.join(variantDir, entry);
        if ((await fs.promises.stat(src)).isDirectory()) {
            const dest = path.join(libDir, entry);
            fs.mkdirSync(dest, { recursive: true });
            for (const file of await fs.promises.readdir(src)) {
                await fs.promises.copyFile(path.join(src, file), path.join(dest, file));
            }
        }
    }

    // CLI shim, mirroring the regular package's bin/tsc.
    await fs.promises.writeFile(path.join(binDir, "tsc"), "#!/usr/bin/env node\nrequire('../lib/tsc.js')\n");
    fs.chmodSync(path.join(binDir, "tsc"), 0o755);

    // Manifest: keep the package name so `require("ohos-typescript")` keeps
    // working downstream; mark the variant through the version suffix.
    const rootPkg = JSON.parse(await fs.promises.readFile(path.join(repoRoot, "package.json"), "utf-8"));
    const pkg = {
        name: rootPkg.name,
        version: `${rootPkg.version}-ats`,
        description: `${rootPkg.description} (ATS variant: .ats/.d.ats support)`,
        author: rootPkg.author,
        homepage: rootPkg.homepage,
        license: rootPkg.license,
        keywords: rootPkg.keywords,
        main: "./lib/typescript.js",
        typings: "./lib/typescript.d.ts",
        bin: { tsc: "./bin/tsc" },
        files: ["bin", "lib"],
    };
    await fs.promises.writeFile(path.join(stagingDir, "package.json"), JSON.stringify(pkg, undefined, 2) + "\n");
}

async function pack() {
    // Plain `npm pack` in the staging directory (no --pack-destination:
    // npm 6, the CI baseline, does not support it). The tarball lands in
    // the staging cwd and is copied out to `built/` under both the
    // versioned and the stable name.
    const res = spawnSync("npm", ["pack", "--ignore-scripts"], {
        cwd: stagingDir,
        encoding: "utf-8",
        shell: true,
    });
    if (res.status !== 0) {
        console.error(res.stdout || "");
        console.error(res.stderr || "");
        console.error("`npm pack` failed for the ATS staging package.");
        process.exit(1);
    }
    const packedName = (res.stdout || "").trim().split("\n").filter(Boolean).pop();
    const packedPath = path.join(stagingDir, packedName);
    fs.copyFileSync(packedPath, path.join(repoRoot, "built", packedName));
    fs.copyFileSync(packedPath, stableTarball);
    console.log(`Packed ${packedName}`);
    console.log(`Stable path: ${path.relative(repoRoot, stableTarball)}`);
}

async function main() {
    ensureVariantBuilt();
    await stage();
    await pack();
}

await main();
