#!/bin/sh
# Copyright (c) 2026 Huawei Device Co., Ltd.
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
# http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

set -eu

cd "$(dirname "$0")/../.."
work=$(mktemp -d)
echo "Trace workspace: $work"

node lib/tsc.js --strict --target es2020 --module commonjs --types node \
    --typeRoots "${TYPE_ROOTS:-node_modules/@types}" --noEmitOnError --outDir "$work" \
    tests/runtime-trace/test.ts tests/runtime-trace/compiler.ts
node --unhandled-rejections=strict "$work/tests/runtime-trace/test.js"

# Copy only inputs. A previous demo/lib may contain incremental build state.
mkdir "$work/demo"
cp -R tests/projects/demo/*.json tests/projects/demo/core tests/projects/demo/animals \
    tests/projects/demo/zoo "$work/demo/"

# Both runs use the same paths so even relative paths in .tsbuildinfo must match.
node lib/tsc.js -b "$work/demo" --pretty false > "$work/plain.log" 2>&1 || {
    cat "$work/plain.log" >&2
    exit 1
}
mv "$work/demo/lib" "$work/plain"
node "$work/tests/runtime-trace/compiler.js" "$work" > "$work/traced.log" 2>&1 || {
    cat "$work/traced.log" >&2
    exit 1
}
diff -u "$work/plain.log" "$work/traced.log"
diff -r "$work/plain" "$work/demo/lib"
echo "Compiler diagnostics and outputs match."
echo "Perfetto trace: $work/typescript-build.json"
