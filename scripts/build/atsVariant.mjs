// ATS variant build plugin.
//
// The ATS variant compiler treats `.ats` / `.d.ats` as aliases of
// `.ets` / `.d.ets` and reuses the existing ETS parsing and checking
// pipeline. Instead of maintaining a separate source branch, the
// variant is produced by injecting a small set of precise textual
// replacements into the compiler sources at esbuild bundle time.
// The on-disk sources are never modified: the regular build in
// `built/local/` is byte-for-byte unaffected, and the ATS variant
// is emitted to `built/local-ats/`.
//
// Run `node scripts/build/atsVariant.mjs --check` to verify that
// every anchor below still matches the current sources exactly once.

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Each entry maps a repo-relative source file to a list of patches.
 * `find` must occur exactly `count` times in the file; the patch
 * fails the build otherwise. Patterns are written with LF endings;
 * CRLF sources are normalized before matching.
 */
export const atsSourcePatches = {
    "src/compiler/types.ts": [
        {
            find: `    Ets = ".ets",
    Dets = ".d.ets"
}`,
            replace: `    Ets = ".ets",
    Dets = ".d.ets",
    Ats = ".ats",
    Dats = ".d.ats"
}`,
            count: 1,
        },
    ],

    "src/compiler/utilities.ts": [
        {
            find: `fileExtensionIsOneOf(path, [Extension.Ets]) ? Extension.Dets : Extension.Dts;`,
            replace: `fileExtensionIsOneOf(path, [Extension.Ets]) ? Extension.Dets :
        fileExtensionIsOneOf(path, [Extension.Ats]) ? Extension.Dats : Extension.Dts;`,
            count: 1,
        },
        {
            find: `        case Extension.Ets:
            return ScriptKind.ETS;`,
            replace: `        case Extension.Ets:
        case Extension.Ats:
            return ScriptKind.ETS;`,
            count: 1,
        },
        {
            find: `export const supportedTSExtensions: readonly Extension[][] = [[Extension.Ts, Extension.Tsx, Extension.Dts, Extension.Ets, Extension.Dets], [Extension.Cts, Extension.Dcts], [Extension.Mts, Extension.Dmts]];`,
            replace: `export const supportedTSExtensions: readonly Extension[][] = [[Extension.Ts, Extension.Tsx, Extension.Dts, Extension.Ets, Extension.Dets, Extension.Ats, Extension.Dats], [Extension.Cts, Extension.Dcts], [Extension.Mts, Extension.Dmts]];`,
            count: 1,
        },
        {
            find: `const supportedTSExtensionsForExtractExtension: readonly Extension[] = [Extension.Dts, Extension.Dcts, Extension.Dmts, Extension.Dets, Extension.Cts, Extension.Mts, Extension.Ts, Extension.Tsx, Extension.Cts, Extension.Mts, Extension.Ets];`,
            replace: `const supportedTSExtensionsForExtractExtension: readonly Extension[] = [Extension.Dts, Extension.Dcts, Extension.Dmts, Extension.Dets, Extension.Dats, Extension.Cts, Extension.Mts, Extension.Ts, Extension.Tsx, Extension.Cts, Extension.Mts, Extension.Ets, Extension.Ats];`,
            count: 1,
        },
        {
            find: `const allSupportedExtensions: readonly Extension[][] = [[Extension.Ts, Extension.Tsx, Extension.Dts, Extension.Ets, Extension.Dets, Extension.Js, Extension.Jsx], [Extension.Cts, Extension.Dcts, Extension.Cjs], [Extension.Mts, Extension.Dmts, Extension.Mjs]];`,
            replace: `const allSupportedExtensions: readonly Extension[][] = [[Extension.Ts, Extension.Tsx, Extension.Dts, Extension.Ets, Extension.Dets, Extension.Ats, Extension.Dats, Extension.Js, Extension.Jsx], [Extension.Cts, Extension.Dcts, Extension.Cjs], [Extension.Mts, Extension.Dmts, Extension.Mjs]];`,
            count: 1,
        },
        {
            find: `export const supportedDeclarationExtensions: readonly Extension[] = [Extension.Dts, Extension.Dcts, Extension.Dmts, Extension.Dets];`,
            replace: `export const supportedDeclarationExtensions: readonly Extension[] = [Extension.Dts, Extension.Dcts, Extension.Dmts, Extension.Dets, Extension.Dats];`,
            count: 1,
        },
        {
            find: `const extensionsToRemove = [Extension.Dts, Extension.Dets, Extension.Dmts, Extension.Dcts, Extension.Mjs, Extension.Mts, Extension.Cjs, Extension.Cts, Extension.Ts, Extension.Js, Extension.Tsx, Extension.Jsx, Extension.Json, Extension.Ets];`,
            replace: `const extensionsToRemove = [Extension.Dts, Extension.Dets, Extension.Dats, Extension.Dmts, Extension.Dcts, Extension.Mjs, Extension.Mts, Extension.Cjs, Extension.Cts, Extension.Ts, Extension.Js, Extension.Tsx, Extension.Jsx, Extension.Json, Extension.Ets, Extension.Ats];`,
            count: 1,
        },
        {
            find: `    return ext === Extension.Ts || ext === Extension.Tsx || ext === Extension.Dts || ext === Extension.Cts || ext === Extension.Mts || ext === Extension.Dmts || ext === Extension.Dcts || ext === Extension.Ets || ext === Extension.Dets;`,
            replace: `    return ext === Extension.Ts || ext === Extension.Tsx || ext === Extension.Dts || ext === Extension.Cts || ext === Extension.Mts || ext === Extension.Dmts || ext === Extension.Dcts || ext === Extension.Ets || ext === Extension.Dets || ext === Extension.Ats || ext === Extension.Dats;`,
            count: 1,
        },
        {
            find: `    if (fileExtensionIs(path, Extension.Ets)) {
        return Extension.Ets;
    }
    return find<Extension>(extensionsToRemove, e => fileExtensionIs(path, e));`,
            replace: `    if (fileExtensionIs(path, Extension.Ets)) {
        return Extension.Ets;
    }
    if (fileExtensionIs(path, Extension.Ats)) {
        return Extension.Ats;
    }
    return find<Extension>(extensionsToRemove, e => fileExtensionIs(path, e));`,
            count: 1,
        },
    ],

    "src/compiler/parser.ts": [
        {
            find: `        if (fileName.endsWith(Extension.Ets)) {
            contextFlags = NodeFlags.EtsContext;
        }`,
            replace: `        if (fileName.endsWith(Extension.Ets) || fileName.endsWith(Extension.Ats)) {
            contextFlags = NodeFlags.EtsContext;
        }`,
            count: 1,
        },
        {
            find: `        statements = (!!sourceFileCompilerOptions.noTransformedKitInParser || !sdkPath || parseDiagnostics.length || languageVersionCallBack?.(fileName)) ?
            statements :`,
            replace: `        statements = (!!sourceFileCompilerOptions.noTransformedKitInParser || !sdkPath || parseDiagnostics.length || languageVersionCallBack?.(fileName) || fileName.endsWith(Extension.Ats)) ?
            statements :`,
            count: 1,
        },
    ],

    "src/compiler/program.ts": [
        {
            find: `!forEach(flatten(supportedExtensionsWithJsonIfResolveJsonModule), extension => fileExtensionIs(canonicalFileName, extension)) && !fileExtensionIs(canonicalFileName, Extension.Ets)) {`,
            replace: `!forEach(flatten(supportedExtensionsWithJsonIfResolveJsonModule), extension => fileExtensionIs(canonicalFileName, extension)) && !fileExtensionIs(canonicalFileName, Extension.Ets) && !fileExtensionIs(canonicalFileName, Extension.Ats)) {`,
            count: 1,
        },
        {
            find: `        case Extension.Dts:
        case Extension.Ets:
        case Extension.Dets:
            // These are always allowed.
            return undefined;`,
            replace: `        case Extension.Dts:
        case Extension.Ets:
        case Extension.Dets:
        case Extension.Ats:
        case Extension.Dats:
            // These are always allowed.
            return undefined;`,
            count: 1,
        },
    ],

    "src/compiler/moduleNameResolver.ts": [
        {
            find: `    TypeScript, /** '.ts', '.tsx', '.d.ts', '.ets' or '.d.ets' */`,
            replace: `    TypeScript, /** '.ts', '.tsx', '.d.ts', '.ets', '.d.ets', '.ats' or '.d.ats' */`,
            count: 1,
        },
        {
            find: `                default: return state.compilerOptions.ets ? tryExtension(Extension.Dets) || tryExtension(Extension.Dts) : tryExtension(Extension.Dts);`,
            replace: `                default: return state.compilerOptions.ets ? tryExtension(Extension.Dets) || tryExtension(Extension.Dats) || tryExtension(Extension.Dts) : tryExtension(Extension.Dts);`,
            count: 1,
        },
        {
            find: `                    if (state.compilerOptions.ets) {
                        return tryExtension(Extension.Ets) || tryExtension(Extension.Ts) || tryExtension(Extension.Tsx) || (useDts ? tryExtension(Extension.Dets) || tryExtension(Extension.Dts) : undefined);
                    }
                    else {
                        return tryExtension(Extension.Ts) || tryExtension(Extension.Tsx) || (useDts ? tryExtension(Extension.Dts) || tryExtension(Extension.Ets) || tryExtension(Extension.Dets) : undefined);
                    }`,
            replace: `                    if (state.compilerOptions.ets) {
                        return tryExtension(Extension.Ets) || tryExtension(Extension.Ats) || tryExtension(Extension.Ts) || tryExtension(Extension.Tsx) || (useDts ? tryExtension(Extension.Dets) || tryExtension(Extension.Dats) || tryExtension(Extension.Dts) : undefined);
                    }
                    else {
                        return tryExtension(Extension.Ts) || tryExtension(Extension.Tsx) || (useDts ? tryExtension(Extension.Dts) || tryExtension(Extension.Ets) || tryExtension(Extension.Ats) || tryExtension(Extension.Dets) || tryExtension(Extension.Dats) : undefined);
                    }`,
            count: 1,
        },
        {
            find: `        case Extensions.TypeScript:
            return extension === Extension.Ts || extension === Extension.Tsx || extension === Extension.Mts || extension === Extension.Cts || extension === Extension.Dts || extension === Extension.Dmts || extension === Extension.Dcts || extension === Extension.Ets || extension === Extension.Dets;
        case Extensions.TsOnly:
            return extension === Extension.Ts || extension === Extension.Tsx || extension === Extension.Mts || extension === Extension.Cts || extension === Extension.Ets;
        case Extensions.DtsOnly:
            return extension === Extension.Dts || extension === Extension.Dmts || extension === Extension.Dcts || extension === Extension.Dets;`,
            replace: `        case Extensions.TypeScript:
            return extension === Extension.Ts || extension === Extension.Tsx || extension === Extension.Mts || extension === Extension.Cts || extension === Extension.Dts || extension === Extension.Dmts || extension === Extension.Dcts || extension === Extension.Ets || extension === Extension.Dets || extension === Extension.Ats || extension === Extension.Dats;
        case Extensions.TsOnly:
            return extension === Extension.Ts || extension === Extension.Tsx || extension === Extension.Mts || extension === Extension.Cts || extension === Extension.Ets || extension === Extension.Ats;
        case Extensions.DtsOnly:
            return extension === Extension.Dts || extension === Extension.Dmts || extension === Extension.Dcts || extension === Extension.Dets || extension === Extension.Dats;`,
            count: 1,
        },
    ],

    "src/compiler/moduleSpecifiers.ts": [
        {
            find: `        case Extension.Dts:
        case Extension.Ets:
        case Extension.Dets:
            return Extension.Js;`,
            replace: `        case Extension.Dts:
        case Extension.Ets:
        case Extension.Dets:
        case Extension.Ats:
        case Extension.Dats:
            return Extension.Js;`,
            count: 1,
        },
    ],

    "src/compiler/watchUtilities.ts": [
        {
            find: `        hasSourceFile((filePathWithoutExtension + Extension.Ets) as Path)) {`,
            replace: `        hasSourceFile((filePathWithoutExtension + Extension.Ets) as Path) ||
        hasSourceFile((filePathWithoutExtension + Extension.Ats) as Path)) {`,
            count: 1,
        },
    ],

    "src/compiler/resolutionCache.ts": [
        {
            find: `        ? [Extension.Ets, Extension.Ts, Extension.Tsx, Extension.Js, Extension.Jsx, Extension.Json]
        : [Extension.Ts, Extension.Tsx, Extension.Js, Extension.Jsx, Extension.Json, Extension.Ets];`,
            replace: `        ? [Extension.Ets, Extension.Ats, Extension.Ts, Extension.Tsx, Extension.Js, Extension.Jsx, Extension.Json]
        : [Extension.Ts, Extension.Tsx, Extension.Js, Extension.Jsx, Extension.Json, Extension.Ets, Extension.Ats];`,
            count: 1,
        },
    ],

    "src/compiler/checker.ts": [
        {
            find: `        if (fileName?.endsWith(Extension.Ets) || etsLibFilesNames.includes(fileName)) {`,
            replace: `        if (fileName?.endsWith(Extension.Ets) || fileName?.endsWith(Extension.Ats) || etsLibFilesNames.includes(fileName)) {`,
            count: 1,
        },
        {
            find: `            resolvedModule && (resolvedModule.extension === ".ets" || resolvedModule.extension === ".d.ets")) {`,
            replace: `            resolvedModule && (resolvedModule.extension === ".ets" || resolvedModule.extension === ".d.ets" || resolvedModule.extension === ".ats" || resolvedModule.extension === ".d.ats")) {`,
            count: 1,
        },
        {
            find: `        if (host.isStaticSourceFile) {
            return host.isStaticSourceFile(sourceFile.fileName);
        }`,
            replace: `        // Files with the '.ats' suffix are ArkTS 1.2 (static) source files and always
        // follow the ArkTS 1.2 checking logic, same as '.ets' files reported as static by the host.
        if (sourceFile.fileName.endsWith(Extension.Ats)) {
            return true;
        }
        if (host.isStaticSourceFile) {
            return host.isStaticSourceFile(sourceFile.fileName);
        }`,
            count: 1,
        },
    ],

    "src/compiler/ohApi.ts": [
        {
            find: `const ETS_DECLARATION = '.d.ets';`,
            replace: `const ETS_DECLARATION = '.d.ets';
const ATS_DECLARATION = '.d.ats';`,
            count: 1,
        },
        {
            find: `    const source = symbol.source.replace(/\\.d.[e]?ts$/, '');`,
            replace: `    const source = symbol.source.replace(/\\.d.[ea]?ts$/, '');`,
            count: 1,
        },
        {
            find: `        if (!symbol || (!inEtsContext && symbol.source.endsWith(ETS_DECLARATION))) {
            return false;
        }`,
            replace: `        if (!symbol || (!inEtsContext && (symbol.source.endsWith(ETS_DECLARATION) || symbol.source.endsWith(ATS_DECLARATION)))) {
            return false;
        }`,
            count: 1,
        },
        {
            find: `                    (!inEtsContext && symbol.source.endsWith(ETS_DECLARATION)) ||`,
            replace: `                    (!inEtsContext && (symbol.source.endsWith(ETS_DECLARATION) || symbol.source.endsWith(ATS_DECLARATION))) ||`,
            count: 1,
        },
    ],
};

function countOccurrences(haystack, needle) {
    let count = 0;
    let index = haystack.indexOf(needle);
    while (index !== -1) {
        count++;
        index = haystack.indexOf(needle, index + needle.length);
    }
    return count;
}

/**
 * Applies the ATS patches for `relPath` to `contents`.
 * Throws when an anchor does not match exactly `count` times so the
 * build fails loudly instead of silently skipping a replacement.
 */
export function applyAtsPatches(relPath, contents) {
    const patches = atsSourcePatches[relPath];
    if (!patches) return contents;
    // Anchors are authored with LF endings; normalize CRLF sources.
    let result = contents.replace(/\r\n/g, "\n");
    patches.forEach((patch, index) => {
        const actual = countOccurrences(result, patch.find);
        if (actual !== patch.count) {
            throw new Error(
                `ATS patch ${index} for ${relPath} expected ${patch.count} occurrence(s) of the anchor but found ${actual}. ` +
                `Update the anchor in scripts/build/atsVariant.mjs to match the current source.`
            );
        }
        result = result.replace(patch.find, patch.replace);
    });
    return result;
}

/**
 * Patches the bundled public declarations (`typescript.d.ts`) so the
 * `Extension` enum matches the ATS variant runtime. This is the only
 * public API surface affected by the source injections; the rest of
 * the declarations are implementation-independent.
 */
export function patchTypescriptDts(contents) {
    const find = `        Ets = ".ets",
        Dets = ".d.ets"
    }`;
    const replace = `        Ets = ".ets",
        Dets = ".d.ets",
        Ats = ".ats",
        Dats = ".d.ats"
    }`;
    const normalized = contents.replace(/\r\n/g, "\n");
    const actual = countOccurrences(normalized, find);
    if (actual !== 1) {
        throw new Error(
            `typescript.d.ts patch expected exactly 1 occurrence of the Extension enum anchor but found ${actual}. ` +
            `Update the anchor in scripts/build/atsVariant.mjs to match the current declarations.`
        );
    }
    return normalized.replace(find, replace);
}

/**
 * esbuild plugin that injects the ATS patches during bundling.
 * Files without patches are left to the default loader.
 */
export function createAtsVariantPlugin() {
    return {
        name: "ats-variant",
        setup: (build) => {
            build.onLoad({ filter: /\.ts$/ }, async (args) => {
                const relPath = path.relative(repoRoot, args.path).split(path.sep).join("/");
                if (!atsSourcePatches[relPath]) return undefined;
                const contents = await fs.promises.readFile(args.path, "utf-8");
                return {
                    contents: applyAtsPatches(relPath, contents),
                    loader: "ts",
                };
            });
        },
    };
}

async function runCheck() {
    let failed = false;
    for (const relPath of Object.keys(atsSourcePatches)) {
        const absPath = path.join(repoRoot, relPath);
        let contents;
        try {
            contents = await fs.promises.readFile(absPath, "utf-8");
        }
        catch {
            console.error(`FAIL ${relPath}: file not found`);
            failed = true;
            continue;
        }
        const normalized = contents.replace(/\r\n/g, "\n");
        const patches = atsSourcePatches[relPath];
        let fileFailed = false;
        patches.forEach((patch, index) => {
            const actual = countOccurrences(normalized, patch.find);
            if (actual !== patch.count) {
                console.error(`FAIL ${relPath} patch ${index}: expected ${patch.count} occurrence(s), found ${actual}`);
                fileFailed = true;
                failed = true;
            }
        });
        if (!fileFailed) {
            console.log(`OK   ${relPath} (${patches.length} patch${patches.length === 1 ? "" : "es"})`);
        }
    }
    if (failed) {
        console.error("ATS patch check failed: anchors no longer match the sources.");
        process.exitCode = 1;
    }
    else {
        console.log("ATS patch check passed.");
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url)) && process.argv.includes("--check")) {
    await runCheck();
}
