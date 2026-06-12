# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

Chrome 可视化网页自动化扩展（Manifest V3），用户无需编写脚本，通过 UI 配置步骤、条件判断和分支流程来自动化网页操作。

## 架构

两个核心 JS 文件通过 Chrome 消息 API 和 `chrome.storage` 通信：

- **popup.js** — 弹窗界面的全部逻辑：状态管理（`appState`）、流程 CRUD、步骤编辑、UI 渲染（纯 DOM 操作，无框架）。流程数据通过 `chrome.storage.local` 持久化，key 为 `visualAutomationBuilderAppState`。
- **content.js** — 注入到目标网页，执行自动化流程（`executeSteps`/`executeStep`）。同时负责元素选取器（picker）的 UI 和事件处理，选取结果也写入 `chrome.storage.local`（key: `visualAutomationPendingPick`）。

**通信流程**：popup.js 通过 `chrome.tabs.sendMessage` 向 content.js 发送 `RUN_AUTOMATION_SCRIPT` / `START_ELEMENT_PICKER` 消息；元素选取结果通过 `chrome.storage.onChanged` 监听回传到 popup。

## 工作流数据结构

```
appState: { currentWorkflowId, workflows[] }
每个 workflow: { id, name, updatedAt, data }
data: { runConfig, steps[], branches[] }
branch: { id, name, collapsed, steps[] }
step: { id, name, collapsed, action, ...actionSpecificFields }
```

步骤动作类型：`click`、`type`、`wait`、`waitFor`、`ifExists`、`log`。条件判断（`ifExists`）支持三种判断方式（`exists`/`text`/`number`）和 then/else 分支跳转。

## 开发

无构建步骤。直接在 `chrome://extensions/` 以开发者模式加载项目目录即可调试。修改 JS/HTML/CSS 后刷新扩展和目标页面生效。

## 权限

`activeTab`、`scripting`、`storage`、`tabs`，host_permissions 为 `<all_urls>`。

## 注意事项

- content.js 运行在网页上下文，不能使用 Chrome API（除消息回调外）；popup.js 运行在扩展上下文，可使用完整 Chrome API。
- 所有 UI 文本为中文，日志输出也是中文。
- 步骤的 `action` 字段变更时，popup.js 会用 `createStep()` 重置该步骤的所有字段（保留 id/name/collapsed）。
