# Almanac

极简个人生活记录与认知演化系统。

人不会想把同一件事聊两遍。Almanac 作为 MCP 挂载在你日常使用的顶级大模型背后，平时正常聊天时静默沉淀经历与思绪，定期由模型自动汇总周期推进，并在极简 PWA 中随时回看。

在线阅读器：https://thaliatwong-uni.github.io/almanac/

## 结构

- **镜像**：双轨时间轴，左列经历、右列思绪。经历按领域配色，思绪按情绪区分；点击表头切换单轨专注，轻触原地编辑，左滑删除。
- **周期**：顶部领域能量条配合同色图点展示本周推进，下方沉淀稳定的日常节律。
- **演化**：追踪习惯、原则、目标与信念的长期版本演进，每条附带原话出处。

## 数据流

```text
Antigravity / Claude / ChatGPT ──▶ almanac-mcp ──▶ GitHub Secret Gist ──▶ Almanac PWA
```

本仓库仅含空壳代码，不含任何个人数据或密钥。每位用户使用自己的 GitHub Token 与私有 Gist，彼此完全隔离。

## 快速开始

### 1. 打开阅读器

访问 https://thaliatwong-uni.github.io/almanac/，在右上角设置中填入仅含 `gist` 权限的 GitHub Classic Token 即可同步。iPhone 可通过 Safari 添加到主屏幕作为独立 App 使用。

### 2. 挂载 MCP

- **本机零依赖版**：需要 Node.js 24+，无需安装依赖或部署云服务，直接配置指向 `mcp-server/index.js`，详见 [mcp-server/README.md](./mcp-server/README.md)。
- **云端 24/7 版**：使用自己的 Cloudflare 免费账号部署 `mcp-worker/`，支持电脑关机后从手机端远程写入，详见 [mcp-worker/README.md](./mcp-worker/README.md)。

## 目录

```text
├── docs/        # 静态 PWA 前端
├── mcp-server/  # 本地 Stdio MCP
└── mcp-worker/  # Cloudflare Workers 远程 MCP
```
