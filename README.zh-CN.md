# Antigrative Memory

**[English](./README.md)** | **简体中文**

专为 **Google Antigravity**（桌面版、IDE、CLI）打造的零依赖**纯项目级记忆**原生插件。所有记忆严格收敛在 `<项目目录>/.ai-memory/` 内，不写任何全局记忆，不与用户全局 `AGENTS.md` 冲突。

## 核心特性

- **开箱即用、零越界**：纯 Node.js（ESM）编写，零第三方依赖、无需常驻后台、无需端口或额外 API Key；绝不修改项目工作区之外的任何文件，且对只读浏览的目录不会自动创建 `.ai-memory/`。
- **严控上下文，永不暴涨**：`SessionStart` 钩子仅注入带更新日期的 `HANDOFF.md`、`INDEX.md`、异常中断检查点与 0-Token 过期维护提醒，采用与 Claude Code `MEMORY.md` 一致的 **200 行 / 25 KB 双重按行封顶**（取先到者，绝不腰斩单行，并优先保障交接单与维护提醒不被截断）。
- **抗漂移检索 + 确定性路径体检**：内置本地 stdio MCP 服务端，检索对 `topics/` 加权、`archive/` 降权并带时间衰减；写入自动过滤 API Key / Token / 私钥；`memory_health` 0-Token 扫描引用文件是否已被删除或晚于笔记修改。
- **后台 `/dream` 定期整理**：Hook 自动记录顶层会话的 `transcriptPath`（0 Token，自动跳过子 Agent 避免循环）；执行 `/dream` 时先生成 `.ai-memory/.backup/latest/` 回滚快照、0-Token 预洗 `transcript.jsonl`（裁掉 ~90% 噪音），再派发独立 `flash` 子 Agent 异步补捞遗漏决策、核对过期文件并压紧 `INDEX.md`。
- **轻量收尾**：完成实质性里程碑后仅做 1 次轻量 `HANDOFF.md` 更新；专题与月度归档按需或由 `/save-memory`、`/dream` 更新。

## 安装方法

### 方式一：CLI 一键安装
```bash
agy plugin install https://github.com/floveey/antigrative-memory
```

### 方式二：手动安装
将整个 `antigrative-memory` 文件夹复制到：
- **全局安装（推荐，各项目独立记忆）**：`%USERPROFILE%\.gemini\config\plugins\antigrative-memory`（macOS/Linux 为 `~/.gemini/config/plugins/antigrative-memory`）
- **仅单项目生效**：`<项目目录>\.agents\plugins\antigrative-memory`

重启 Antigravity，在右侧 **Customizations > Installed** 中确认 **Antigrative Memory** 已开启即可，之后打开任意项目均无需重复配置。

## 使用指南

### 1. 新开项目（从 0 开始）
- **直接开工，无需初始化**：单纯只读浏览目录不会生成 `.ai-memory/`；开始修改项目文件后，Hook 会自动记录改动轨迹，每完成一个实质性里程碑自动更新 1 次 `HANDOFF.md`。
- **关键节点沉淀专题**：拍板技术栈、目录边界或踩到重要环境坑时，输入 `/save-memory`，将决策理由与文件路径指针写入 `topics/<模块>.md` 并更新 `INDEX.md`。
- **Git 仓库建议**：公开仓库或不希望提交个人笔记时，在项目 `.gitignore` 中添加 `.ai-memory/`；私有项目如需跨机同步记忆，可随代码一并提交。

### 2. 已有项目（中途接入老项目）
- **首次接入做一次冷启动建档**：打开项目后，直接发送一句：
  > “先快速浏览这个项目的目录结构、核心模块和关键配置，然后用 `/save-memory` 初始化 `.ai-memory/`（只记架构要点、注意事项和文件路径指针，不抄正文和源码）。”
- **后续新开会话**：`SessionStart` 会自动注入交接单与专题目录，直接接着推进任务即可，无需反复介绍背景。
- **手改代码后的过期提醒**：即使你绕开 AI 手动修改或删除了源码，下次开场时 0-Token 路径自检会自动标出对应专题可能过期并提示整理。

### 3. 日常节奏与指令
- **平时开发**：无需干预（里程碑收尾自动更新 `HANDOFF.md`，异常强关由 `.checkpoint.json` 兜底）。
- **`/save-memory`**：重要拍板或阶段结束时手动执行，更新 `HANDOFF.md`、追加月度归档并原位更新 `topics/*.md`。
- **`/dream`**：开场看到 `Memory Maintenance Suggested` 提醒或大重构后执行；自动打快照、预洗近期会话日志，并在后台 `flash` 子 Agent 中异步整理，不占主会话上下文。
- **`/audit-memory`**：先运行确定性 `memory_health` 体检，再在当前会话中逐项对照真实文件人工审计清理。

## 存储结构与核心文件

所有记忆文件均保存在 `<项目目录>/.ai-memory/` 下，正式交付物（代码、方案、文档等）始终位于 `.ai-memory/` 之外并作为唯一事实源：

| 文件 / 目录 | 作用 | 更新方式 |
| :--- | :--- | :--- |
| `HANDOFF.md` | **短期交接单**：上次完成了什么、改了哪些文件、遗留问题及下一步（≤ 25 行） | 高频覆盖写（里程碑收尾或 `/save-memory`） |
| `INDEX.md` | **长期专题目录**：列出 `topics/` 下各专题的一句话说明，供开场快速定位（建议 ≤ 120 行） | 低频更新（新增/合并/删除专题时） |
| `topics/<slug>.md` | **模块级元信息**：架构取舍原因、约束与避坑点，以及真实文件路径指针（一模块一文件） | 原位覆盖更新，避免重复建档 |
| `archive/YYYY-MM.md` | **按月里程碑流水**：1–2 行带绝对日期（`YYYY-MM-DD`）的简短记录 | 按月追加 |
| `.checkpoint.json` / `.state.json` | 异常中断防丢文件清单与近期顶层会话 `transcriptPath` 索引 | Hook 0-Token 自动维护 |
| `.backup/latest/` | 最近一次 `/dream` 整理前的完整 Markdown 快照，可随时覆盖回滚 | `/dream` 自动生成 |

## 隐私与安全边界

- 所有记忆读写与检索均在本地完成，不调用外部记忆服务、不上传本地记录。
- 写入记忆与预洗会话日志时自动对常见 API Key、Token、Bearer Header 和私钥执行脱敏替换（`[REDACTED]`）。
- 若你在全局 `AGENTS.md` 中要求“修改任何文件前必须确认并建 `.bak`”，可按需在全局规则中仅对 `<当前工作区>/.ai-memory/` 添加定向豁免，以免记忆更新频繁触发二次确认。

## 开发与测试

```bash
npm test
agy plugin validate --strict .
```
