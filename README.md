# Meridian

**经纬 · 极简个人认知与生活建模系统**

> 子午线既是时间基准（日常节律），也是方向坐标（内在演化）。  
> **Meridian** 是一个对话驱动的个人数字镜像：你只需自然地聊天或导入笔记，AI 帮你从日常碎片中忠实沉淀「经历」与「思绪」，并随时间跨天归纳出你的日常节律、行为习惯、行动原则、长期目标与核心信念的变迁。

🔗 **在线体验（纯本地 PWA，零服务器）**：https://thaliatwong-uni.github.io/meridian/

---

## 设计哲学

- **对话即入口，告别填表与打卡**：没有繁琐的表单和待办勾选压力，所有记录在自然对话与笔记导入中发生。
- **客观白描，绝不评判**：严格区分「客观事实」与「主观评语/建议」，单次事件记为经历，只有经多条真实证据支撑的规律才归纳为习惯、原则或观念变迁；每条深层归纳均附带**用户原话节选**。
- **由表及里的三屏秩序**：
  - **`对话`**：无边框居中流式对话画布，支持多会话切换、Markdown/TXT 日记导入、提炼内容原地微调再采纳。
  - **`镜像`**：当下生活的横截面——上半区为中轴对称的**双轨时间轴（左「经历」｜右「思绪」）**，下半区为 AI 后台自动归纳的**「日常节律」**画像。
  - **`演化`**：由表及里的深层自我模型——**`习惯 › 原则 › 目标 › 信念`**，每条记录下方直接展开其版本演进轨迹与触发原话。

---

## 使用方式

### 方式一：直接使用在线 PWA（推荐 · 0 服务器成本）

1. 在电脑或 iPhone Safari 打开 https://thaliatwong-uni.github.io/meridian/（iPhone 可点「分享 → 添加到主屏幕」全屏使用）；
2. 点击右上角 **`⚙`**，填入你自己的 **OpenAI 兼容 API Key**（默认适配 DeepSeek `https://api.deepseek.com` / `deepseek-flash`）；
3. **（可选）免费跨端云同步**：在 `⚙` 中填入仅含 `gist` 权限的 GitHub Token，Meridian 会自动在你的账号下创建私密 Secret Gist（`meridian-cloud-data.json`），实现手机与电脑自动同步。

### 方式二：本地运行 / Docker 自托管（Node.js 24 + 内置 SQLite）

仓库根目录包含完整的零依赖 Node.js 24 后端（使用内置 `node:sqlite`）：

```bash
# 本地启动（需要 Node.js >= 24）
node server.js
# 访问 http://127.0.0.1:3456
```

或使用 Docker 部署到任意平台（如 Zeabur / Railway / 自有服务器）：

```bash
docker build -t meridian .
docker run -p 3456:3456 -v ./data:/data -e ACCESS_PASSWORD=your-password meridian
```

---

## 隐私与数据主权

- **纯本地与私有存储**：在线 PWA 版的所有数据仅存于你当前设备的浏览器本地或你私有的 Secret Gist；API Key 与 GitHub Token 永远不会上传至 Gist 或写入导出备份。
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
