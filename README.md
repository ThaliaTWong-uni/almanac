# Almanac

**历书 · 极简个人生活记录与认知演化系统**

> 历书记录时间流转与四季节律，年鉴沉淀一个人的思想变迁。  
> **Almanac** 是一个对话驱动的个人数字历书：你只需自然地聊天或导入笔记，AI 在温和陪伴的同时，在后台静默帮你从日常碎片中忠实沉淀「经历」与「思绪」，并随时间归纳出你的日常节律、本周推进，以及习惯、原则、目标与信念的长期演化轨迹。

🔗 **在线体验（纯本地 PWA，零服务器）**：https://thaliatwong-uni.github.io/almanac/

---

## 核心理念与三屏秩序

- **对话即入口，告别填表与打卡**：没有繁琐的表单与待办勾选压力，所有记录在自然对话与笔记导入中发生。
- **陪伴与记录分离**：对话时以有温度、懂分寸的长期伙伴回应；后台提炼严守客观白描铁律，不夹带 AI 评语，每条深层归纳均附带**用户原话节选**。
- **由表及里的三屏结构**：
  - **`对话`**：无边框居中流式对话画布，Gemini/GPT 风格多行自适应输入框，支持多会话切换、Markdown/TXT 日记导入、提炼项原地微调再采纳。
  - **`镜像`**：当下生活的横截面——
    - **双轨时间轴（左「经历」｜右「思绪」）**：按「今天 / 昨天 / 更早」轻盈分段，经历按领域色标区分、思绪按正/中/负情绪色温区分；点击「经历」或「思绪」可切入全宽单轨专注阅读；支持按月份筛选、轻触文字原地编辑、左滑极简删除。
    - **日常节律 & 本周推进（Done List）**：由 AI 在后台自动归纳，同样支持原地轻触编辑与左滑删除。
  - **`演化`**：由表及里的深层自我模型——**`习惯 › 原则 › 目标 › 信念`**，每条记录下方直接展开版本演进轨迹与触发原话。

---

## 使用方式

### 方式一：直接使用在线 PWA（推荐 · 0 服务器成本）

1. 在电脑或 iPhone Safari 打开 https://thaliatwong-uni.github.io/almanac/（iPhone 可点击底部「分享 → 添加到主屏幕」作为独立 App 使用）。
2. 点击右上角 **`⚙`**，填入你自己的 **OpenAI 兼容 API Key**（默认适配 DeepSeek `https://api.deepseek.com`；主对话推荐 `deepseek-v4-pro` 或 `deepseek-flash`，后台静默归纳会自动走 `deepseek-flash` 以节省成本）。
3. **（可选）免费跨端云同步**：在 `⚙` 中填入仅含 `gist` 权限的 GitHub Classic Token（`ghp_` 开头），Almanac 会自动在你的账号下创建私密 Secret Gist，实现 Mac 与 iPhone 切回自动静默同步。

### 方式二：本地运行 / Docker 自托管（Node.js 24 + 内置 SQLite）

仓库根目录包含完整的零依赖 Node.js 24 后端（使用内置 `node:sqlite`）：

```bash
# 本地启动（需要 Node.js >= 24）
node server.js
# 访问 http://127.0.0.1:3456
```

或使用 Docker 部署：

```bash
docker build -t almanac .
docker run -p 3456:3456 -v ./data:/data -e ACCESS_PASSWORD=your-password almanac
```

---

## 隐私与数据主权

- **纯前端空壳 + 私有存储**：本仓库仅包含前端与服务端代码，**不包含任何个人数据**。在线 PWA 版的所有数据仅存于你当前设备的浏览器本地或你私有的 Secret Gist；API Key 与 GitHub Token 永远不会上传至 Gist 或写入导出备份。
- **随时可迁移**：支持一键导出完整 **Markdown 个人说明书** 与 **JSON 数据备份**（支持 JSON 导入恢复）。

---

## 项目结构

```text
├── docs/              # 纯前端离线 PWA 版（托管于 GitHub Pages，支持私有 Gist 同步）
├── public/            # 后端模式前端静态文件
├── server.js          # 零依赖 Node.js HTTP 服务与 REST / SSE 流式 API
├── db.js              # Node 24 内置 SQLite 数据层
├── ai-extractor.js    # 流式对话、客观提炼、自动节律归纳与跨天深度归纳引擎
├── Dockerfile         # 容器化部署配置
└── DEPLOY.md          # 详细部署与手机主屏幕安装指南
```
