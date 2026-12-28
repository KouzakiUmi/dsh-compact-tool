<div align="center">

# Compact Tool for DSH

**调整 DSH 的上下文压缩，在输入框里实时看到触发点。**

为 DeepSeek Harness 内置的 `compaction-basic` 提供设置页、按模型覆盖，以及输入框页脚的上下文用量环。

[![npm](https://img.shields.io/npm/v/@mileskent/dsh-compact-tool?color=3b82f6&label=npm)](https://www.npmjs.com/package/@mileskent/dsh-compact-tool)
[![license](https://img.shields.io/badge/license-MIT-64748b)](LICENSE)
[![DSH Core](https://img.shields.io/badge/DSH_Core-%3E%3D0.4.0--alpha.2-64748b)](#兼容性)

[快速开始](#快速开始) · [功能](#功能) · [配置写入](#配置写入) · [兼容性](#兼容性) · [架构](#架构) · [构建](#构建与本地安装)

<img src="https://raw.githubusercontent.com/KouzakiUmi/dsh-compact-tool/main/assets/banner.svg" width="1200" alt="Compact Tool for DSH：上下文窗口条标出压缩触发点与保留点，用量到达触发点后旧消息被摘要替换，输入框页脚的环形图显示同一份实时用量（示意图）">

</div>

---

## 快速开始

```console
dsh plugin --profile desktop add @mileskent/dsh-compact-tool
```

`desktop` 是示例 Profile，请替换为实际目标。**DSH NEXT Desktop 使用目标桌面壳提供的 DSH Desktop CLI**；不要用独立 npm 公共 CLI 管理保留的 `desktop` Profile。

1. **安装并启用**：按部署方式重载或重启，让 Host 与 Client 一起生效。插件管理页可见 `include:compact-tool`。
2. **打开「设置 → 上下文压缩」**：调整全局策略，或为某个模型单独覆盖。
3. **回到对话**：输入框页脚的环形图显示当前上下文用量，琥珀色刻度标出压缩触发点；点击环形图查看用量明细并调整当前模型的策略。

改动写入 Profile 的配置补丁，**新会话使用新配置**，已挂载的会话沿用原有配置。

## 功能预览

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/KouzakiUmi/dsh-compact-tool/main/assets/screenshots/context-panel-dark.png">
  <img src="https://raw.githubusercontent.com/KouzakiUmi/dsh-compact-tool/main/assets/screenshots/context-panel-light.png" width="460" alt="输入框页脚的环形用量图与展开的面板：系统、工具、消息三段用量，琥珀色触发点，绿色保留点，以及触发、预留、保留三个滑块">
</picture>

输入框页脚的环形用量图展开后的面板，随主题切换。示意图为旧版「原文保留」模式界面；新版默认模式显示引用上限并在第三个快捷滑块上调整引用比例。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/KouzakiUmi/dsh-compact-tool/main/assets/screenshots/settings-dark.png">
  <img src="https://raw.githubusercontent.com/KouzakiUmi/dsh-compact-tool/main/assets/screenshots/settings-light.png" width="700" alt="设置 → 上下文压缩：全局策略、预算条和按模型覆盖">
</picture>

「设置 → 上下文压缩」：全局策略、预算条和按模型覆盖。

两张图由 `src/client` 的组件在浏览器里渲染，文字、边框和图表颜色取自 DSH 主题文件，圆角、阴影和字号用组件自带的回退值；数据为示例数据，不是运行中的 DSH 截图。

## 压缩机制说明（`compaction-basic` ≥ 0.4.0-alpha.2）

本版本适配 DSH Core `0.4.0-alpha.2` 起引入、`0.4.0-rc.1` 沿用的压缩契约（`0.4.0-alpha.2` 与 `0.4.0-rc.1` 的 `config.ts`、`types.ts`、`output-cap.ts` 源码逐字一致）：

- **触发点公式**：`T = floor(min(窗口 × thresholdRatio, 窗口 − headroomTokens))`。**不再从触发点扣除请求输出预留 `O`**。默认 `thresholdRatio = 0.9`、`headroomTokens = 32768`。
- **两种压缩保留模式（`retainTail`）**：
  - `retainTail: false`（默认，引用模式）：检查点包含 `<compacted-summary>` 摘要和 `<recent-messages>` 近期对话**文本引用**。引用上限为 `min(quoteTokens, floor(窗口 × quoteRatio))`（默认 `quoteTokens = 32768`、`quoteRatio = 0.16`），是上限而非保证值；长工具参数/结果会截中段，推理与失败工具调用默认不引用。此模式下 `retainRatio` / `retainTokens` 不影响保留量。
  - `retainTail: true`（原文尾部模式）：在摘要后保留原始消息尾部，预算为 `retainTokens` 或 `floor((窗口 − O) × retainRatio)`，且运行时必须小于 `T`；不做 `<recent-messages>` 引用。手动 `/compact` 与上下文溢出恢复路径不保留原文尾部。
  - 常规压力压缩仍保护未跟有助手消息的工具调用步骤；手动 `/compact` 与溢出恢复按各自边界选区。
- **摘要预算与失败暂停**：
  - `compactionRetries` 已被引擎移除（每次压缩是一次事务，内部按 `maxSummaryOmissions` 尝试截工具结果与丢弃最旧消息）。插件不再写入该键；若现有预设配置里残留了旧版写入的 `compactionRetries`，任意一次保存会自动**仅删除这个废弃键**（不改动其他独立配置，也不会改名成 `maxPressureFailures`）。
  - `maxTokens`：摘要输出上限，未设时取显式 `headroomTokens`、否则取 `65536`。
  - `minSummaryTokens`：默认 `min(16384, 生效 maxTokens)`，必须 `<= maxTokens`。未设专用摘要模型时，触发点上方必须为摘要留出至少 `minSummaryTokens` 的实际输出空间；不满足时模型切换会被拒绝（`MODEL_SWITCH_COMPACTION_FAILED`），步间自动压缩会被跳过。
  - `maxPressureFailures`（默认 `3`，最小 `1`）：同一模型连续步间压力压缩失败达到该次数后暂停该路由的自动步间压缩，直到一次压缩成功或切换模型；摘要输入超限（`SummaryTooLargeError` 或 provider 报上下文超长）一次即触发暂停。`TargetPressureConfigError` 不增加该计数。
  - `maxOverflowRetries`（默认 `1`）：上下文溢出恢复（含 `max-tokens` 截断后降容重发）的尝试上限。

## 功能

### 设置页：设置 → 上下文压缩

- **全局策略**：`auto`、`thresholdRatio`、`headroomTokens`、`retainTail`（保留模式开关），按模式展示 `quoteRatio` / `quoteTokens` / `quoteBeforeSummary` / `includeFailedToolCalls`（默认引用模式）或 `retainRatio` / `retainTokens`（原文尾部模式），以及 `maxTokens`、`minSummaryTokens`、`maxPressureFailures`、`maxSummaryOmissions`、`maxOverflowRetries`、`summaryToolResultLimits`（`thresholdChars` / `headChars` / `tailChars`）和摘要模型路由。
- **预算条**：按所选预览模型的上下文窗口（来自 `modelInfo`）画出触发点、尾部 headroom 余量，以及当前模式的原文保留预算或引用上限。预览读取正在编辑的乐观草稿；「估算输出预留」输入框只在原文尾部比例模式下显示，且只影响该模式的保留预算估算。
- **按模型覆盖**：从当前 provider / 模型目录下拉新增覆盖行；字段带「继承全局」开关，取消继承写入当前生效值，勾选恢复继承（`null` 删除该字段）。`modelPolicies` 若为 `!!js` 表达式，行列表提示在预设文件中编辑，不崩溃也不覆盖表达式。
- **提交前预检**：所有滑块、数值输入、继承开关和模式切换在写入乐观草稿与去抖队列之前，先用与 Host 共享的加载校验（`validatePolicyConfig`）加上目标路由 `modelInfo` 窗口的运行时预算检查（`runtimeBudgetCheck`）判定；不合法的候选值不写入并在编辑器顶部给出提示（支持 `minSummaryTokens` 默认值随 `maxTokens` 变化形成的不连续合法区间）。窗口正在查询期间冻结依赖窗口的写入与继承操作。

### 输入框页脚：上下文用量环

页脚的环形图取代内置的上下文用量环（仅在本插件环形图实际挂载的 dock 容器内隐藏原生环）：显示实时使用率，琥珀色刻度标出真实触发点 `min(窗口 × 触发比例, 窗口 − 预留余量)`，预测占用 token 到达触发点后环形填充转为琥珀色。

点击环形图打开锚定面板：

- 实时压力：系统、工具、消息三段用量，叠加触发点和当前模式的原文保留点或引用上限标记。
- 三个快速滑块：触发比例、预留余量，以及当前模式的原文保留比例或引用比例上限，写入**当前模型**的覆盖行。
- 「该模型使用专属策略」开关，以及通往完整对话框的「更多设置…」。

### 模型选择器：⚙ 压缩设置…

模型菜单底部的 ⚙ 项（标准 `<button role="menuitem">`，支持菜单方向键与 Tab 漫游）关闭菜单并打开当前会话的页脚压缩面板。

## 配置写入

- 写入通道是 `ctx.configEditor.edit`。使用 agent preset 的组合下，写入每个含 `compaction` 组的 preset 声明条目的 `config.plugins` 中的 `compaction-basic` 行；没有 preset 的组合直接写宿主的 `compaction-basic` 行。
- 默认 preset 先写入并作为界面的读取来源，其余 preset 在后台依次追平；追平按本次触碰的字段或 `summaryToolResultLimits` 子键粒度复制，遇到预设独立配置冲突、原配置本就非法或含 `!!js` 表达式无法证明时保留原配置并记录警告，**绝不整行覆盖次要预设**。
- `patchGlobal`：`null` 值删除该键；`summaryToolResultLimits` 按子键合并（子键 `null` 删除该子键）；`modelPolicies` 整体替换。传入白名单之外的未知键（含非 `null` 的 `compactionRetries`）会明确报错拒绝，不会静默过滤后写入。
- `setModelPolicy(provider, model, fields)`：按 `provider` + `model` 写入覆盖行；`null` 删除行内字段（含 `summaryToolResultLimits` 子键 `null` 删除），纯删除操作后行内只剩 `provider`/`model` 时整行移除；空对象 `{}` 显式创建空覆盖行。
- `removeModelPolicy`：删除整行，恢复全局继承。当已知目标模型窗口下整行删除会使路由落入引擎拒绝的运行时预算时，界面阻止删除。
- 同一个作用域的连续可合并编辑合并为一次写入（嵌套 `summaryToolResultLimits` 子键同步合并）；遇到「整对象 `null` 删除后紧接局部子键设置」这种增量合并无法无损表达的顺序时，去抖队列自动先把前一次写入推入串行链执行再排入后一次写入，保证持久结果与顺序执行完全一致、不复活已删子键。

## 兼容性

| 项目 | 内容 |
|---|---|
| 最低宿主要求（`engines.dsh` 与 `dsh.compatibility.runtime`） | `>=0.4.0-alpha.2`（无安装上限；`0.4.0-alpha.2` 是完整新触发公式、`retainTail`/`quote` 与 `minSummaryTokens` 契约同时生效的最低版本，`0.4.0-alpha.1` 和 `0.3.x`/`0.2.x` 不再支持） |
| 本次离线运行验证版本（`dsh.compatibility.verified`） | `0.4.0-rc.1`（Host 挂载、真实 `resolveConfig` 写入门、随机矩阵对拍、客户端 ModuleLoader 与插槽注册/卸载） |
| peer 依赖 | `@deepseek-ai/cordis`（支持 `^4.0.1` 等）、`react ^18.2.0 \|\| 19.3.1` |
| 宿主服务 | `llm`、`configEditor`（可选读取 `agentPresets.defaultId`） |
| 客户端 | 运行时使用 `remote`、`slots`、`locale` 三个服务；`dsh.client.inject` 声明 `@deepseek-ai/` 下的 `dsh-api-session-controller`、`dsh-api-remotes`、`dsh-client-locale`、`dsh-client-ui-slots`、`dsh-client-ui-layout`、`dsh-client-ui-settings`、`dsh-client-ui-model-selection` |

插件挂载在 DSH 的 Web 客户端内，不修改 DSH Core。构建后可用 Electron / DSH 自带 Node 运行离线测试（`DSH_INSTALL_DIR` 可指向 `@deepseek-ai/dsh` 包目录或桌面 `app.asar` 根目录）：

```console
npm run build
node scripts/test-client-guards.mjs
DSH_INSTALL_DIR=<path-to-dsh-or-app.asar> node scripts/test-dsh-runtime.mjs
DSH_INSTALL_DIR=<path-to-dsh-or-app.asar> node scripts/test-policy-contract.mjs
```

## 架构

```
src/index.ts          Host: CompactToolController extends TypertRemoteService
                      namespace `compactTool`，service key `compactTool`
                      @Remote: describe / catalog / modelInfo / effectiveFor
                              / patchGlobal / setModelPolicy / removeModelPolicy
src/shared.ts         Host↔Client 共享的 wire 类型、17 策略键白名单、默认值、
                      mergePolicy（原始继承链）与叶子补丁 apply/combine 工具
src/policy.ts         零外部依赖的 RC1 加载校验镜像 validatePolicyConfig
                      与 !!js 延迟位置相交判定（Host 写入门与 Client 预检共用）
src/targets.ts        定位 preset 内的 compaction-basic 配置行
src/client/index.tsx  Client: remote $mount + locale + 槽位注册
src/client/*.tsx      SettingsPage / DockEntry / PolicyDialog / GearOption / BudgetBar /
                      PolicyEditor / controls
build.mjs             esbuild：lib/index.js (ESM, external @deepseek-ai/*)
                      lib/client.js (ModuleLoader CJS factory)
```

`@Remote` 方法由网关 SRC 描述符推导（参数 → src-json，末尾 `signal` → cancellation）。客户端用等价的手写 InvocationDescriptor，调用返回 `RemoteResult`（`{ok,value}` 或 `{ok:false,error}`）。

## 构建与本地安装

```console
npm ci
npm run build      # → lib/index.js + lib/client.js（含 banner 校验）
npm run watch
```

克隆仓库并完成构建后，在仓库目录运行以下 PowerShell 命令。`desktop` 可以替换为你的 DSH profile 名。

```powershell
$pluginPath = (Get-Location).Path
dsh plugin --profile desktop add "link:$pluginPath"
```

## License

[MIT](LICENSE)
