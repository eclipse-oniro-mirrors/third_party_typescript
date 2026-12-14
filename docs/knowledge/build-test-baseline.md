# 构建与测试基线知识

本文只记录构建命令、测试布局与基线工作流。

## 核心模型

构建工具是 `hereby`（`Herebyfile.mjs`，经 `.gulp.js` shim 暴露为 npm 脚本），构建在仓库根执行。OH 侧另有 `BUILD.gn`（GN）与 `bundle.json`（OH bundle 元数据）。构建使用 Node 14.20.0。

| 命令 | 作用 |
|---|---|
| `npm run build` | 全量构建（compiler + tests） |
| `npm run build:compiler` | 仅 compiler（`hereby local`） |
| `npm run build:compiler:ats` | ATS 变体编译器（`hereby tsc-ats`，输出 `built/local-ats/tsc.js`） |
| `npm run build:typescript:ats` | ATS 变体 API 库（`hereby typescript-ats`，输出 `built/local-ats/typescript.js` + 补丁版 `typescript.d.ts`） |
| `npm run pack:ats` | 打包可安装 ATS tgz（稳定路径 `built/ohos-typescript-ats.tgz`，产物缺失时自动构建） |
| `npm run check:ats-patches` | 校验 ATS 注入锚点与当前源码匹配 |
| `npm run smoke:ats` | ATS 变体自动化冒烟（7 项断言，含 API 与 tgz 安装验收） |
| `npm run build:tests` | 仅 tests（`hereby tests`） |
| `npm run test` | 执行测试（`hereby runtests-parallel --light=false`） |
| `npm run lint` | `hereby lint` |
| `npm run baseline` | 接受新基线（`hereby baseline-accept`） |
| `npm run test:system-api` | OH 系统 API 测试 |
| `npm run clean` | 清理产物 |
| `npm run release` | LKG（Last Known Good）发布 |
| `node lib/tsc` | 直接运行 compiler |

## ATS 变体编译器

`.ats` / `.d.ats` 是 ArkTS 静态源文件后缀。为避免在磁盘源码中引入 `.ats` 分支逻辑（污染普通版行为），变体采用**构建时源码注入**：

- 规则表与注入插件在 `scripts/build/atsVariant.mjs`：`atsSourcePatches` 描述"锚点文本 → 替换文本 + 预期匹配次数"，覆盖 10 个 compiler 源码文件的 28 处替换（Extension 枚举、ScriptKind 映射、模块解析候选、声明输出后缀、parser EtsContext、kit 导入检查等）。
- `Herebyfile.mjs` 的 `createBundler` 支持 `extraPlugins`；`tsc-ats` 任务用 `createAtsVariantPlugin()` 在 esbuild `onLoad` 时对源码做**内存替换**后打包，磁盘 `src/` 不回写，普通版 `built/local/` 产物不受影响。
- 变体输出 `built/local-ats/tsc.js`，并把 `lib.*.d.ts` 复制到同目录（编译器按自身路径定位默认库）。`.ats` 被识别为 `ScriptKind.ETS`，复用 ETS 解析与检查；`.ats` 文件跳过 `processKit` 变换（视作 ArkTS 1.2 静态源）。
- 锚点校验：任一 `find` 在源码中出现次数 ≠ `count` 时构建失败（防止源码漂移后静默跳过替换）；`npm run check:ats-patches` 单独执行该校验，CI/升级 master 后应先跑。
- API 库与声明：`typescript-ats` 任务用同一注入插件打包 `src/typescript/typescript.ts`（`createBundler` 的 `exportIsTsObject` 分支已改为**追加**而非覆盖 `plugins`，extraPlugins 在该类目标上同样生效；普通版产物经 sha256 对比无影响）。`typescript.d.ts` 由普通版 bundle 产物经 `patchTypescriptDts` 补丁（仅 `Extension` 枚举加 `Ats/Dats`）生成，与变体运行时一致。
- 可安装制品：`pack:ats`（`scripts/build/atsPack.mjs`）组装 `built/ats-package/`（`package.json` 保持包名 `ohos-typescript`、版本加 `-ats` 后缀，`main`/`typings`/`bin` 指向 ATS 版）并 `npm pack` 产出 `built/ohos-typescript-ats.tgz`（稳定路径）+ 带版本文件名副本。迁移工具用 `TYPESCRIPT_NPM_PACKAGE=<ats-tgz> npm run install-ohos-typescript` 或 `build_linter.py --typescript <ats-tgz>` 消费。
- GN 包装：`BUILD.gn` 的 `action("build_typescript_ats")`（`compile_typescript_ats.py`）把 `built/ohos-typescript-ats.tgz` 复制到 `$target_out_dir/ohos-typescript-ats.tgz`；tgz 缺失时自动在仓根跑 `npm run pack:ats`。下游按 `//third_party/typescript:build_typescript_ats` 引用。
- 门禁/干净源码树自举：门禁预安装阶段不含 `third_party/typescript`，`compile_typescript_ats.py` 的 `ensure_node_modules()` 检测 `node_modules/.bin/hereby` 缺失时自动安装 devDependencies（`npm install --legacy-peer-deps --no-package-lock --no-audit --no-fund`），CI 无需额外预安装步骤；自举安装要求能访问已配置的 npm registry。
- Node 14 兼容（CI 基线 Node.js 14.21.1 / npm 6.14.17）：ATS 构建子进程经 `NODE_OPTIONS --require` 预加载 `scripts/build/nodePerformanceShim.cjs`（用内置 `perf_hooks` 补齐 Node 16 才有的 `performance`/`PerformanceObserver` 全局，LKG 编译器在模块作用域读取它们；Node 16+ 上为 no-op）；`npm pack` 不用 npm 6 不支持的 `--pack-destination`，在 `built/ats-package/` staging 目录内打包后复制版本化 tgz 与稳定名 tgz 到 `built/`；安装加 `--no-package-lock` 规避 npm 6 对 `lockfileVersion 3` 的不兼容（`cb() never called!`），并保证构建前后 `package-lock.json` 不被改写。
- 自动化冒烟：`npm run smoke:ats` 跑 7 项断言——`.ats` 编译 emit 与模块解析、`--declaration` 产出 `.d.ats`、`.d.ats` 导入的类型检查（TS2322）、ETS struct 语法、普通版仍拒绝 `.ats`（TS6054 隔离守卫）、**库 API**（`createSourceFile` 映射 ScriptKind.ETS + `createProgram` 跨文件 `.ats`/`.d.ats`）、**tgz 安装验收**（装包后 `require("ohos-typescript")` 可用）。变体缺失时自动先构建；失败时保留临时夹具目录便于排查。
- 维护规则：上游改动导致锚点失配时，**更新 `atsSourcePatches` 的锚点**使其重新匹配，禁止把替换直接写回 `src/`；新增 `.ats` 支持点时先加规则并跑 `check:ats-patches` + `smoke:ats`。

## 测试布局

| 目录 | 内容 |
|---|---|
| `tests/cases/compiler/` | 编译器用例 |
| `tests/cases/conformance/` | 一致性用例（标准 TS 行为守卫） |
| `tests/cases/project/` | 项目级用例 |
| `tests/baselines/local/` | 本地预期输出 |
| `tests/baselines/reference/` | 参考预期输出 |
| `tests/arkTSTest/` | ArkTS 用例，`node run.js -v1.0 -D` / `-v1.1 -D` |
| `tests/system_api_test/` | OH 系统 API 测试 |
| `tests/dets/` | `.d.ets` 用例 |
| `tests/ts_extra_tests/` | 额外 TS 用例 |
| `tests/issues_cookbook_tests/` | issue 用例 |
| `tests/verify_3rd_libs/` | 三方库验证 |
| `tests/projects/` | 测试工程配置 |

## 一键测试入口

`scripts/auto-test-runner.sh` 封装 4 个 suite，依赖 npm/node/python3：

| suite | 内容 | 内部命令 |
|---|---|---|
| `tsc-native` | 编译器原生测试 | `npm ci`→`npm run build`→`npm run release`→`npm run test` |
| `ts-extra` | 扩展 TS 用例 | `tests/ts_extra_tests/run_ts_case.py test_ts_cases -tsc ../../bin/tsc -v4.9` |
| `arkts` | ArkTS Linter 1.0+1.1 | `npm pack`→`tests/arkTSTest` `npm install`→`node run.js -D -v1.0` / `-v1.1` |
| `system-api` | OH 系统 API | `npm ci`→`npm run test:system-api` |

```sh
./scripts/auto-test-runner.sh --all                  # 全套
./scripts/auto-test-runner.sh --suite <suite>         # 单 suite
./scripts/auto-test-runner.sh --all --fail-fast       # 失败即停
```

## 基线工作流

用例的预期输出落在 `tests/baselines/`。改了用例预期或 compiler 行为后：

1. 执行 `npm run test`，对比本地与基线
2. 确认差异**是预期内的**（不是回归）
3. `npm run baseline` 接受新基线
4. 提交时包含基线变更

`tests/arkTSTest/` 有 `ignorecase.json` 控制忽略用例；运行前需在仓库根 `npm pack`，再到 `tests/arkTSTest` `npm install`。

## 约束

- **必须**在仓库根执行构建命令，不在子目录。
- 改用例预期**必须**执行 `npm run baseline` 接受基线并在提交中包含。
- **不要**为让测试通过而改基线掩盖回归；基线差异必须先确认是预期内。
- **不要**跳过 `tests/cases/conformance`——它是标准 TS 向后兼容的守卫。
- ArkTS 用例 1.0 与 1.1 两版**都要**执行。
- 涉及设备/集成的行为**必须**补板侧证据，不能只靠 `npm test`。

## 修改前检查

- [ ] 构建是否在仓库根执行？
- [ ] 用例预期变更是否执行了 `npm run baseline`？
- [ ] conformance 用例是否通过（向后兼容）？
- [ ] arkTSTest 1.0 与 1.1 是否都执行？

## 代码和测试

- 构建：`Herebyfile.mjs`、`package.json`、`BUILD.gn`、`bundle.json`、`scripts/`
- 测试运行：`scripts/auto-test-runner.sh`、`tests/arkTSTest/run.js`、`src/testRunner/`
- 失败排查：`scripts/failed-tests.cjs`
