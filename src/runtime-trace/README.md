<!--
Copyright (c) 2026 Huawei Device Co., Ltd.
Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
-->

# 用 Runtime Trace 测试 TypeScript 编译器

[追踪模块](index.ts)通过显式埋点记录函数耗时。[编译测试](../../tests/runtime-trace/compiler.ts)在独立 Node.js 进程中包装编译器实例的方法，编译仓库的 [demo 工程](../../tests/projects/demo)。编译器源码和默认构建入口保持原样。直接运行 `node lib/tsc.js` 不会自动生成这份 Trace。

## 运行一次真实编译

在仓库根目录执行。需要 Node.js、POSIX shell、`diff` 和仓库已有的开发依赖 `@types/node`。使用仓库自带的 TypeScript 4.9.5，无需全局安装 TypeScript。

```sh
sh tests/runtime-trace/run.sh
```

如果没有安装仓库开发依赖，可以只在临时目录准备仓库锁定的 Node 类型声明。

```sh
deps=$(mktemp -d)
npm install --prefix "$deps" --ignore-scripts --no-audit --no-fund @types/node@18.11.7
TYPE_ROOTS="$deps/node_modules/@types" sh tests/runtime-trace/run.sh
```

[run.sh](../../tests/runtime-trace/run.sh) 每次创建新的临时目录，最后打印 `typescript-build.json` 的绝对路径。脚本依次完成以下检查。

1. 用 `lib/tsc.js` 单独编译模块和测试，启用严格类型检查，执行[同步、异步与异常单测](../../tests/runtime-trace/test.ts)。模块未加入 `src/tsconfig.json`、默认测试入口或 npm 发布包。
2. 复制 demo 的输入文件，按原有项目引用顺序构建 `core → animals → zoo`。对照组运行 `node lib/tsc.js -b`，将生成的 `lib` 目录整体移到 `plain`，包括增量缓存。
3. 在相同路径上通过 `lib/typescript.js` 的 `SolutionBuilder` 再做一次完整构建，采集选定函数。检查各项目的创建、语义检查和输出事件，以及 `dog.ts` 的检查事件是否属于 `animals`。
4. 用 `diff` 比较两次诊断日志和输出目录，包括 JavaScript、声明文件和 `.tsbuildinfo`。两次构建均成功且比较一致时，打印 `Compiler diagnostics and outputs match.`。失败时在首行打印的临时目录查看 `plain.log`、`traced.log` 和已有产物。

测试使用工作区当前的 `lib/tsc.js` 和 `lib/typescript.js`。仅修改 `src/compiler/` 下的源码不会更新这两个文件。测试其他编译器版本时，确保对照组与采集组加载同一版本的 CLI 和 API 构建产物。

## 埋点在哪里

所有编译器埋点都在 [compiler.ts](../../tests/runtime-trace/compiler.ts)。`trace` 记录一次调用，`wrap` 返回一个保留 `this` 和参数的包装函数，测试辅助函数 `byFile` 把文件名加入事件名。原方法只执行一次。

| 位置 | 事件 | 覆盖范围 |
| --- | --- | --- |
| `solution.build()` | `SolutionBuilder.build · demo` | 本次构建，不含 Node 启动、模块加载和 JSON 写入 |
| `host.createProgram` | `core · createProgram`、`getSourceFile · lib.dom.d.ts` | 创建各项目的 BuilderProgram，获取源码和声明文件 |
| `builder` | `animals · getSemanticDiagnostics`、`animals · emit` 等 | 各类诊断和项目输出 |
| `builder.getProgram()` | `getBindAndCheckDiagnostics · dog.ts`、`emit · dog.ts` | 单文件检查与输出 |
| `host` | `readFile · dog.ts`、`writeFile · dog.js` | 经过该宿主的文件读写 |

例如，下面两行分别展示项目级和文件级埋点。需要增加观察点时，在 `host.createProgram` 返回 `builder` 之前包装相应实例的方法。

```ts
builder.getSemanticDiagnostics = wrap(project + " · getSemanticDiagnostics", builder.getSemanticDiagnostics);
program.emit = byFile("emit", program.emit, file => file?.fileName ?? "all");
```

共享的 `compilerHost.getSourceFile` 只在创建项目期间包装，随后在 `finally` 中恢复，避免跨项目重复计时。`getBindAndCheckDiagnostics` 是当前编译器的内部方法，测试仅在本地补充类型并检查其存在性。升级后若该断言失败，需要重新核对方法签名和调用路径。

只有实际经过包装方法的调用才有事件。闭包内部直接调用的 `checkSourceFile` 等函数无法在这里逐个计时。若要采集这些函数，需要另行在源码或专用构建中插入埋点。

## 在 Perfetto 中读图

1. 打开 [Perfetto](https://ui.perfetto.dev/)，选择 **Open trace file**，加载脚本打印的 `typescript-build.json`。
2. 展开进程下的 **Sync** 轨道。从 `SolutionBuilder.build · demo` 向下看三个项目的 `createProgram`、`getSemanticDiagnostics` 和 `emit`。本例采用同步构建，只有一条同步轨道是正常现象。
3. 搜索 `dog.ts`，点击 `getBindAndCheckDiagnostics · dog.ts`，查看 **Duration** 和 **Arguments**。其 `parentId` 对应 `animals · getSemanticDiagnostics` 的 `id`。搜索 `lib.dom.d.ts` 可以比较不同项目对同一声明文件的检查耗时。

输出为 [Chrome Trace Event JSON](https://perfetto.dev/docs/getting-started/other-formats)。`ts` 和 `dur` 的单位均为微秒。父事件耗时包含子事件，统计时不要跨层累加。时间包含埋点开销，单次结果适合定位热点。事件名包含文件基本名，参数中只记录调用关系和状态，不记录源码、函数实参、返回值或异常内容。

## 单独测试异步函数

在同一终端从仓库根目录运行以下命令。若类型声明在临时目录，先执行 `export TYPE_ROOTS="$deps/node_modules/@types"`。

```sh
trace_dir=$(mktemp -d)
node lib/tsc.js --strict --target es2020 --module commonjs --types node \
    --typeRoots "${TYPE_ROOTS:-node_modules/@types}" --noEmitOnError \
    --outDir "$trace_dir" tests/runtime-trace/test.ts
node --unhandled-rejections=strict "$trace_dir/tests/runtime-trace/test.js"

TRACE_DIR="$trace_dir" node <<'JS'
const fs = require("fs");
const { createTracer } = require(process.env.TRACE_DIR + "/src/runtime-trace/index.js");
const { trace, wrap, stop } = createTracer();
const load = wrap("load", async ms => {
    await new Promise(resolve => setTimeout(resolve, ms));
    return trace("parse", JSON.parse, '{"ok":true}');
});

async function main() {
    await trace("batch", () => Promise.allSettled([load(40), load(15)]));
    const file = process.env.TRACE_DIR + "/async.json";
    fs.writeFileSync(file, JSON.stringify(stop()));
    console.log(file);
}
main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
JS
```

导入 `async.json` 后，两次并发的 `load` 各占一条逻辑轨道，等待结束后的 `parse` 通过 `parentId` 关联到对应的 `load`。异步耗时包含等待时间，轨道号不代表系统线程。

- `createTracer()` 创建独立的内存记录。建议按批次采集，避免长期积累事件。
- `trace(name, fn, ...args)` 立即调用函数。需要保留接收者时可写成 `trace("read", () => obj.read(path))`。
- `wrap(name, fn)` 用于重复调用普通函数或方法。同步调用直接返回结果或抛出原异常。原生 Promise 会返回新的链式 Promise，完成值或拒绝原因保持不变。回调和自定义 thenable 需要先转为 Promise。
- `stop()` 返回可序列化的 `{ traceEvents }`。存在未完成调用时会抛错并保留记录，可在全部完成后重试。停止后包装函数直接调用原函数，重复停止会抛错。
