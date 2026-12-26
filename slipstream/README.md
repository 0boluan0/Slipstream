# Slipstream 开发说明

**卡住哪一块，就划哪一块。** 给中文母语者的英文数学论文与教材阅读工具：框选或粘贴眼前不懂的局部内容，在原文旁看中文，按需查概念，查懂后关闭浮窗继续读。保存卡片和本文速查按需使用。

[产品首页](../README.md) · [English](../README.en.md) · [产品规格](../SPEC.md) · [阅读功能说明](../docs/reading-pins.md)

## Next 源码预览

[本机安装、快捷键、隐私与限制](../docs/next.md) · Mac 本机包使用独立的 `com.slipstream.next` 身份，沿用文稿目录。完成下方依赖与公式模型安装后，在干净的 Git 检出中运行 `npm run build:next`。生成的临时签名 DMG 仅供本机使用，公开分发仍按签名、公证和双端配对流程进行。

Apple 芯片和 macOS 14+ 可在设置中下载约 3 GB 的本机阅读包，或运行 `npm run setup:on-device`。通过内置试读后启用。开发集可运行 `npm run eval:on-device -- clarifications`，实际回答需单独评判。见[评测说明](eval/README.md)。

Apple 芯片版 Next 额外编译 macOS 文字服务。需要 Node.js 安装中包含 `include/node/node_api.h`。在「应用程序」中启动一次后，可在支持「服务」的程序中选择一小段文字，右键点「服务」→「用 Slipstream 阅读所选文字」。

## 环境与启动

- macOS 12+
- Node.js 22.12+
- Xcode Command Line Tools（Apple Vision OCR 辅助程序）

从本目录运行：

```bash
npm ci
npm run setup:formula-models
npm run dev
```

`Option + Shift + S` 截图阅读，`Option + C` 读取已复制文字，`Command + ,` 打开设置；粘贴英文后用“开始阅读”或 `Command + Enter` 提交。截图需要 macOS 屏幕录制权限，纯文字阅读不需要。

专业阅读可配置本机 Ollama、DeepSeek、OpenAI、Anthropic 或兼容端点。基础翻译使用 Google Translate，必要时回退至 MyMemory。首次配置用内置数学图片实际检查识图、翻译和选词解释，界面展示当前模型的试读结果；不发送当前阅读材料。

无需配置服务即可查看界面：运行 `npm run dev:ui-fixture`。默认打开数学阅读首页，载入试读后可查看中文、公式和概念解释；界面明确标注固定回复，不连接模型。该预览使用临时目录，不读取实际剪贴板或截图。

Mac 安装包自带本地公式 OCR，无需用户安装 Python 或单独下载公式模型。这些模型与可选的本机阅读包用途不同。源码构建需先下载固定摘要的模型；模型许可见 `licenses/`，实现说明见[公式识别说明](../docs/local-formula-ocr.md)。

## 核心模块

| 模块 | 责任 |
| --- | --- |
| `src/main/reading-pins.js` | 独立窗口、截图/OCR、文字入口、请求生命周期、选词解释与保存 |
| `src/main/reading-service.js` | 翻译与术语契约、原文匹配、可为空的推荐、上下文解释 |
| `src/main/reading-document.js` | 分段与段落状态，保留独立公式 |
| `src/main/reading-pin/` | 中文阅读卡片、英文对照、原图与公式核对 |
| `src/shared/reading-math.cjs` | LaTeX 规范化与本地渲染 |
| `src/main/term-card-store.js` | Markdown 持久化、关联与外部编辑冲突保护 |
| `src/main/term-library.js`、`term-library/` | 本地卡片盒的搜索、编辑和关联浏览 |
| `src/renderer/components/` | 阅读首页、首次设置、服务与快捷键配置 |
| `src/main/legacy/`、`src/shared/legacy/`、`src/renderer/legacy/` | 已冻结的旧行动工作区：只服务历史结果和兼容性探测 |
| `eval/` | 阅读质量评测集（开发集；封存集在仓库外），见[评测说明](eval/README.md) |

完整边界见[架构](../docs/ARCHITECTURE.md)与[隐私说明](../docs/PRIVACY.md)。旧行动工作区已冻结，只接受兼容性和安全修复；详细约束保留在[兼容契约](../docs/legacy/action-workspace-contract.md)和[开发参考](../docs/legacy/action-workspace-development.md)。

## 验证

```bash
npm run check:formula-ocr
npm test
npm run lint
npm run build:renderer
npm run check:reading-home
```

- `npm test` 的第一步是 `test:unit`（`test/*.test.mjs`，Node 自带测试框架，几秒完成），写法见[单元测试说明](test/README.md)。冻结的行动工作区检查在 `npm run test:legacy`，CI 和发布前检查都会运行。
- `check:reading-home` 使用真实 Electron、生产渲染构建和临时目录，覆盖首页 → 粘贴示例 → 独立阅读卡片 → 解释 → 保存 → 首页卡片盒，并检查首次设置及 200% 排版。回复为固定示例，不调用模型或读取屏幕。
- `check:reading-pins` 覆盖术语契约、本地存储、原生卡片与卡片盒、数学渲染和预览配置。
- `check:reading-math` 检查 LaTeX 保留、核对界面、渲染、复制和存储。
- 阅读流程见[阅读验收说明](../docs/reading-pins.md)。测试和 Issue 只使用自拟或已授权材料。

## 构建阅读预览

```bash
npm run build:reading-preview
```

此脚本创建独立身份 `com.slipstream.reading-preview` 的本地预览应用，输出路径记录为 `READING_PREVIEW_APP=…`。使用单独的配置目录与稳定应用身份，避免与原版 Slipstream 的权限混淆；预览不注册登录启动项，也不从正式版更新源安装更新。

脚本要求本机恰有一个可用 Developer ID Application 身份，并使用该身份签名。将后续构建放在相同安装路径并保持签名身份，有助于保持 macOS 权限。此命令不做 Apple 公证或公开发布，缺少所需签名身份会直接停止。

不要将临时构建路径当作长期安装路径。首次授权后若 macOS 要求重启，退出并从固定路径正常启动，再验证实际截图。

## 发布

阅读版从 1.1.0 开始提供正式安装包，使用 `com.slipstream.app` 与既有应用内更新渠道。正式发布运行 `npm run release:signed`，核对两个架构的签名、公证、安装包、更新元数据和校验和后，再发布同一提交的版本标签。

对外提供阅读预览 DMG 前，还须运行 `npm run release:notarize-preview` 和 `npm run check:preview-distribution`；命令参数与清单更新见[预览公证流程](../docs/code-signing.md#notarize-a-reading-preview-installer)。

公证凭据可通过已验证的 Keychain profile 提供：设置 `APPLE_KEYCHAIN` 为钥匙串路径，`APPLE_KEYCHAIN_PROFILE` 为 profile 名称。凭据保留在本机钥匙串，不写入仓库。完整流程见[发布说明](../docs/RELEASE.md)。
