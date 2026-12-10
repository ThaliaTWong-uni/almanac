# Almanac

**历书 · MCP 驱动的极简个人生活记录与认知演化系统**

> 历书记录时间流转与四季节律，年鉴沉淀一个人的思想变迁。  
> **人不会想把同一件事聊两遍。** Almanac 不再要求你专门去跟一个小模型聊天，而是作为标准 **MCP（Model Context Protocol）** 挂载在你日常使用的顶级大模型（Antigravity / Claude / ChatGPT）背后：平时正常聊天时静默沉淀「经历」与「思绪」，定期由顶级模型汇总「本周推进」与「日常节律」，并在手机端通过极简 PWA 随时回看与追踪长期演化。

🔗 **在线阅读器（纯静态 PWA，零服务器成本）**：https://thaliatwong-uni.github.io/almanac/

---

## 核心架构

```text
Antigravity / Claude / ChatGPT (顶级模型对话 + 定时自动汇总)
                     │  Stdio / Streamable HTTP MCP
                     ▼
        almanac-mcp (个人本地 Node / 自建 Cloudflare Workers)
                     │  Read-Modify-Write
                     ▼
          GitHub 私有 Secret Gist (唯一云端数据真相源)
                     │  切回前台自动静默拉取 + 按 ID 合并
                     ▼
         iPhone / Web Almanac PWA (纯粹的阅读与微调空间)
```

---

## 三重时间尺度的极简界面

Almanac PWA 移除了冗余的对话框与填表压力，只保留由浅入深的三屏秩序：

- **`镜像`（日 · 切片）**：中轴对称的双轨时间轴（左「经历」｜右「思绪」），按「今天 / 昨天 / 更早」轻盈分段；经历按领域色标区分、思绪按正/中/负情绪色温区分；点击「经历」或「思绪」可切入全宽单轨专注阅读；支持按月筛选、轻触文字无跳动原地编辑、左滑极简删除，展开历史后右下角浮现一键收起回顶按钮。
- **`周期`（周 · 律动）**：
  - **本周推进（Done List）**：顶部 6px 领域能量分布条 + 按领域分组 + 同色实心图点 `● ● ●`，直观呈现本周精力重心与扎实成果。
  - **日常节律**：仅沉淀跨多天稳定重复的固定作息，同样支持原地轻触编辑与左滑删除。
- **`演化`（年 · 沉淀）**：**`习惯 › 原则 › 目标 › 信念`**，记录深层自我模型的版本演进轨迹（Diff），每条均附带逐字摘录的用户原话。

---

## 快速开始

### 方式一：2 分钟极速上手（零云端部署 · 推荐）

前端 PWA 是完全无状态的纯静态阅读器，任何人都可直接打开使用，数据 100% 隔离在各自的私有 Gist 中；MCP 只需在自己电脑上零依赖运行：

1. **配置手机 / 网页阅读器**：
   - 打开 https://thaliatwong-uni.github.io/almanac/（iPhone 可「分享 → 添加到主屏幕」作为独立 App 使用）。
   - 点右上角 **`⚙`**，填入你自己的仅含 `gist` 权限的 GitHub Classic Token（`ghp_` 开头）保存即可。
2. **挂载本机零依赖 MCP（无需 `npm install`，需 Node.js >= 24）**：
   - 克隆本仓库后，在 Antigravity（`~/.gemini/config/mcp_config.json`）、Claude Desktop 或 Cursor 中加入指向 `mcp-server/index.js` 的配置并填入同一个 `ALMANAC_GITHUB_TOKEN`（详见 [`mcp-server/README.md`](./mcp-server/README.md)）。

### 方式二：进阶 · 自行部署 24/7 云端 MCP（Cloudflare Workers 免费额度）

如果你希望在电脑关机时也能从手机原生 **Claude / ChatGPT App** 或 **iOS 快捷指令** 24 小时远程写入自己的私有 Gist，可用自己的免费 Cloudflare 账号部署一份独立实例（约 2 分钟，详见 [`mcp-worker/README.md`](./mcp-worker/README.md)）。

### MCP 暴露能力

- **5 个 Tools**：`log_mirror_entry`、`read_mirror_timeline`、`update_mirror_summary`、`record_evolution_shift`、`query_evolution`（内置 48 小时周期哨兵与 7 天周度演化提醒）
- **2 个 Resources**：`almanac://mirror/recent`、`almanac://evolution/snapshot`
- **1 个 Prompt**：`synthesize_evolution`

---

## 隐私与数据主权

- **空壳代码 + 私有存储**：本仓库仅含前端阅读器与 MCP 服务端代码，**不包含任何个人数据或密钥**。每位用户各自运行自己的 MCP 实例并使用自己的 GitHub Token，所有个人记录仅存于各自的浏览器本地与私有 Secret Gist。
- **随时可迁移**：PWA 设置内支持一键导出完整 **Markdown 个人说明书** 与 **JSON 数据备份**（支持 JSON 导入恢复）。

---

## 项目结构

```text
├── docs/              # Almanac 纯静态 PWA 前端（GitHub Pages 托管，私有 Gist 同步）
├── mcp-server/        # 零依赖 Node.js 本地 Stdio MCP Server（开箱即用）
├── mcp-worker/        # 24/7 Cloudflare Workers 远程 MCP（Streamable HTTP + /capture）
├── server.js / db.js  # 可选：早期本地 Node 24 + SQLite 自托管版本
└── Dockerfile         # 可选：容器化部署配置
```
