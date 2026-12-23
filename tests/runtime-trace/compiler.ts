/*
 * Copyright (c) 2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { strict as assert } from "assert";
import { writeFileSync } from "fs";
import { basename, dirname, join, resolve } from "path";
import type { CancellationToken, Diagnostic, Program, SourceFile } from "../../lib/typescript";
import { createTracer } from "../../src/runtime-trace";

// This test runs from a temporary output tree. Load the same compiler as the CLI control build.
const ts: typeof import("../../lib/typescript") = require(resolve("lib/typescript.js"));
const { trace, wrap, stop } = createTracer();
const host = ts.createSolutionBuilderHost();
const createProgram = host.createProgram;

function byFile<This, Args extends unknown[], Result>(
    method: string,
    fn: (this: This, ...args: Args) => Result,
    fileName: (...args: Args) => string,
) {
    return function (this: This, ...args: Args): Result {
        const label = method + " · " + basename(fileName(...args));
        return trace(label, () => fn.apply(this, args));
    };
}

// getBindAndCheckDiagnostics is internal to this fork and absent from the public declarations.
interface CompilerProgram extends Program {
    getBindAndCheckDiagnostics(file: SourceFile, token?: CancellationToken, forLinter?: boolean): readonly Diagnostic[];
}

host.readFile = byFile("readFile", host.readFile, file => file);
if (host.writeFile) host.writeFile = byFile("writeFile", host.writeFile, file => file);

host.createProgram = function (...args) {
    const [, options, compilerHost] = args;
    assert(compilerHost && typeof options?.configFilePath === "string");
    const project = basename(dirname(options.configFilePath));
    const original = compilerHost.getSourceFile;
    compilerHost.getSourceFile = byFile("getSourceFile", original, file => file);
    let builder;
    try {
        builder = trace(project + " · createProgram", () => createProgram.apply(this, args));
    }
    finally {
        // The solution builder can reuse the host across projects.
        compilerHost.getSourceFile = original;
    }

    builder.getConfigFileParsingDiagnostics = wrap(
        project + " · getConfigFileParsingDiagnostics", builder.getConfigFileParsingDiagnostics,
    );
    builder.getOptionsDiagnostics = wrap(project + " · getOptionsDiagnostics", builder.getOptionsDiagnostics);
    builder.getGlobalDiagnostics = wrap(project + " · getGlobalDiagnostics", builder.getGlobalDiagnostics);
    builder.getSyntacticDiagnostics = wrap(project + " · getSyntacticDiagnostics", builder.getSyntacticDiagnostics);
    builder.getSemanticDiagnostics = wrap(project + " · getSemanticDiagnostics", builder.getSemanticDiagnostics);
    builder.emit = wrap(project + " · emit", builder.emit);

    const program = builder.getProgram() as CompilerProgram;
    assert.equal(typeof program.getBindAndCheckDiagnostics, "function");
    program.getBindAndCheckDiagnostics = byFile(
        "getBindAndCheckDiagnostics", program.getBindAndCheckDiagnostics, file => file.fileName,
    );
    program.emit = byFile("emit", program.emit, file => file?.fileName ?? "all");
    return builder;
};

const directory = process.argv[2];
assert(directory, "Expected the temporary directory prepared by run.sh");
const solution = ts.createSolutionBuilder(host, [join(directory, "demo")], {});
const status = trace("SolutionBuilder.build · demo", () => solution.build());
const recording = stop();
writeFileSync(join(directory, "typescript-build.json"), JSON.stringify(recording));
assert.equal(status, ts.ExitStatus.Success);

const events = recording.traceEvents;
for (const project of ["core", "animals", "zoo"]) {
    for (const method of ["createProgram", "getSemanticDiagnostics", "emit"]) {
        const name = project + " · " + method;
        assert(events.some(event => event.name === name), `Missing ${name}`);
    }
}
const check = events.find(event => event.name === "getBindAndCheckDiagnostics · dog.ts");
assert(check?.ph === "X");
assert(events.some(event => event.ph === "X" && event.args.id === check.args.parentId
    && event.name === "animals · getSemanticDiagnostics"));
