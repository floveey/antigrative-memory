# Antigrative Memory

**[English](./README.md)** | **简体中文**

专为 **Google Antigravity**（桌面版、IDE、CLI）打造的零依赖**纯项目级记忆**原生插件。所有记忆严格收敛在 `<项目目录>/.ai-memory/` 内，不写任何全局记忆，不与你的全局 `AGENTS.md` 冲突。

- **开箱即用、零越界**：纯 Node.js（ESM）编写，零第三方依赖、无需后台常驻服务、无需开端口或额外 API Key，绝不修改项目工作区之外的任何文件。
- **严控上下文，永不暴涨**：`SessionStart` 钩子仅注入带更新日期的 `HANDOFF.md`、`INDEX.md`、异常中断检查点及 0-Token 过期维护提醒，采用与 Claude Code `MEMORY.md` 一致的 **200 行 / 25 KB 双重按行封顶**（取先到者，绝不腰斩单行，并优先保障交接单与维护提醒不被截断）。
- **抗漂移检索 + 确定性路径体检**：内置本地 MCP 服务端，检索对 `topics/` 加权、`archive/` 降权并带时间衰减；写入自动过滤 API Key / Token / 私钥；`memory_health` 0-Token 扫描引用文件是否已删除或晚于笔记修改。
- **后台 `/dream` 定期整理**：Hook 自动记录项目会话的 `transcriptPath`（0 Token）；执行 `/dream` 时自动生成 `.ai-memory/.backup/latest/` 回滚快照、0-Token 预洗 `transcript.jsonl`（裁掉 ~90% 噪音），并派发独立 `flash` 子 Agent 异步补捞遗漏决策、核对过期文件与压紧 `INDEX.md`。
- **轻量收尾**：完成实质性里程碑后仅做 1 次轻量 `HANDOFF.md` 更新；专题与月度归档按需或由 `/save-memory`、`/dream` 更新。

## 安装方法

### 方式一：CLI 一键安装
```bash
agy plugin install https://github.com/floveey/antigrative-memory
```

### 方式二：手动安装
将整个 `antigrative-memory` 文件夹复制到：
- **全局安装（每个项目独立记忆）**：`%USERPROFILE%\.gemini\config\plugins\antigrative-memory`（macOS/Linux 为 `~/.gemini/config/plugins/antigrative-memory`）
- **仅单项目生效**：`<项目目录>\.agents\plugins\antigrative-memory`

重启 Antigravity，在右侧 **Customizations > Installed** 中确认 **Antigrative Memory** 已开启。

## 常用指令

- `/save-memory`：总结当前进度，更新 `HANDOFF.md`、月度归档并原位更新相关专题笔记。
- `/dream`：打回滚快照、预洗近期会话日志，并在后台 `flash` 子 Agent 中异步整理项目记忆（补捞漏记决策、核对过期引用、消冲突、压缩 `INDEX.md`）。
- `/audit-memory`：先运行确定性 `memory_health` 体检，再对照真实文件人工审计清理 `.ai-memory/`。

## 存储结构

所有文件均位于 `<项目目录>/.ai-memory/`：
- `HANDOFF.md`：最新交接单（≤ 25 行）
- `INDEX.md`：精简专题目录
- `topics/<slug>.md`：按模块维护的决策依据、踩坑点与文件路径指针（原位更新）
- `archive/YYYY-MM.md`：按月归档的简短里程碑流水
- `.checkpoint.json` / `.state.json` / `.backup/latest/`：防中断检查点、会话轨迹索引与 `/dream` 整理前快照

## 开发与测试

```bash
npm test
agy plugin validate --strict .
```
