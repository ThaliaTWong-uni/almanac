# Almanac MCP Server

零外部依赖的 Node.js（>= 24）MCP Server，直接读写你现有的 **GitHub 私有 Gist（`meridian-cloud-data.json`）**，与手机端 **Almanac PWA** 共享同一份云端数据。

## 暴露能力

- **5 个 Tools**：
  - `log_mirror_entry`：向「镜像」双轨时间轴写入客观经历（带分类色标）或主观思绪（带正/中/负情绪色温），内置 48 小时周期哨兵与 7 天周度演化提醒。
  - `read_mirror_timeline`：拉取最近 N 天的双轨记录。
  - `update_mirror_summary`：由宿主顶级模型刷新「日常节律」与「本周推进」。
  - `record_evolution_shift`：新增或演进一条「习惯 / 原则 / 目标 / 信念」（自动追加版本 Diff，附逐字原话）。
  - `query_evolution`：一键读取当前个人模型快照。
- **2 个 Resources**：`almanac://mirror/recent`、`almanac://evolution/snapshot`
- **1 个 Prompt**：`synthesize_evolution`

## 接入 Antigravity（电脑与手机浏览器访问均生效）

在 `~/.gemini/config/mcp_config.json` 中加入：

```json
{
  "mcpServers": {
    "almanac": {
      "command": "node",
      "args": ["/Users/universeend/.gemini/antigravity/scratch/mirror-os/mcp-server/index.js"],
      "env": {
        "ALMANAC_GITHUB_TOKEN": "ghp_你的含gist权限的ClassicToken"
      }
    }
  }
}
```

## 配合定时自动汇总（Antigravity `/automation`）

在 Antigravity 里输入 `/automation`，创建一个每 2 天（或每周日 21:00）运行的定时任务，指令写：

> 调用 `almanac` MCP 的 `read_mirror_timeline(7)` 与 `query_evolution()`，结合我最近一周的经历和思绪，调用 `update_mirror_summary` 静默更新「日常节律」与「本周推进」（宁缺毋滥，不记焦虑抱怨和普通吃喝）。如有明确值得沉淀的演化草案，简单整理后告诉我即可。
