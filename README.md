# Almanac

极简个人生活记录与认知演化系统。

属于你自己的跨模型个人记忆层。Almanac 将你在日常对话中自然流露的经历、思绪与认知演进沉淀至你自己的 Google Drive，通过远程 MCP 随你自由迁移于各大主流模型之间，并在极简 PWA 中随时回看。

在线使用：https://thaliatwong-uni.github.io/almanac/

## 三屏结构

- **镜像**：双轨时间轴，左列经历、右列思绪。经历按领域配色，思绪按情绪区分；点击表头切换单轨专注，轻触原地编辑，左滑删除。
- **周期**：顶部领域能量条配合同色图点展示本周推进，下方沉淀稳定的日常节律。
- **演化**：追踪习惯、原则、目标与信念的长期版本演进，每条附带原话出处。

## 隐私与零数据库架构

```text
Antigravity / ChatGPT / Claude ──▶ 无状态 MCP 网关 ──▶ 你的 Google Drive ──▶ Almanac PWA
```

Almanac 云端不设任何用户数据库。所有记录 100% 保存在你自己 Google Drive 的 `Almanac/almanac-data.json` 文件中，随时可见、可下载、可带走。

## 快速开始

### 1. 登录并获取专属连接

1. 打开 https://thaliatwong-uni.github.io/almanac/，iPhone 可通过 Safari 添加到主屏幕作为独立 App 使用。
2. 点击右上角设置，选择「使用 Google 登录」并勾选允许访问 Google Drive 文件权限。
3. 登录后点击「复制私有 MCP 链接」。

### 2. 接入你常用的 AI

#### ChatGPT · 需 Plus 及以上

网页端进入 Settings → Apps & Connectors → Advanced 开启 Developer mode，返回新建连接器：名称填 `Almanac`，URL 粘贴你的专属连接，Authentication 选 No authentication 保存，手机端 App 自动同步。

#### Claude · 需 Pro 及以上

进入 Settings → Connectors → Add custom connector，名称填 `Almanac`，粘贴你的专属连接保存，手机端 App 自动同步。

#### Antigravity · 免费可用

1. 打开 `~/.gemini/config/mcp_config.json`，加入以下配置并重启或新开对话：

```json
{
  "mcpServers": {
    "almanac": {
      "url": "你的专属 MCP 连接"
    }
  }
}
```

2. 如需日常聊天自动静默记录，在 `~/.gemini/config/rules/almanac.md` 写入下方触发规则，首次调用 `log_mirror_entry` 时允许自动执行即可。
3. 如需每天定时自动汇总，可在 Antigravity 中输入 `/automation`，创建每日定时任务调用 `read_mirror_timeline` 与 `update_mirror_summary`。

### 3. 触发规则模板

将以下内容按所用客户端填入对应位置，AI 即可在日常聊天时自动辨认并记录：

- **ChatGPT**：Settings → Personalization → Custom instructions
- **Claude**：Settings → Profile → Personal preferences
- **Antigravity**：写入 `~/.gemini/config/rules/almanac.md`

```text
我挂载了名为 Almanac 的个人历书 MCP 工具：
1. 聊到我真实发生的经历时，调用 log_mirror_entry 记为 experience 并归类；表达个人偏好、有分量的思考或明显情绪波动时，记为 thought 并标注情绪底色。正文保持客观白描，不夹带评语。
2. 和你协作完成一项阶段性工作产出（如写完方案/PPT、完成代码功能、上线发布等）收尾时，静默调用 log_mirror_entry 记为「工作」类 experience，用极简一句话概括做了什么（约 15～25 字，不写过多细节）；同一天围绕同一项目连续推进时，用 append_to_id 收拢进同一条并刷新精简 summary。
3. 同一场对话围绕同一话题连续展开时，传入上一条的 append_to_id 并刷新 summary，将新原话收进二级细节，避免时间轴刷屏；所有 summary 保持极简（约 15～30 字一句话点出核心即可，细节留在二级条目里），换了新话题再新开一条。
4. 写代码、改稿、查资料、问客观知识或纯寒暄的零碎过程中，绝不调用（工作类仅在阶段性成果收尾时归纳一次）。
5. 习惯、原则、目标与信念仅在我复盘并明确确认后调用 record_evolution_shift；收到周期哨兵提醒时，顺手刷新本周推进与日常节律。
```

## 目录与自托管

```text
├── docs/        # 静态 PWA 前端
├── mcp-worker/  # Cloudflare Workers 无状态远程 MCP 网关
└── mcp-server/  # 零依赖 Node.js 本地 Stdio MCP
```

开发者也可基于 `mcp-worker/` 或 `mcp-server/` 自行部署独立实例，详见各自目录内的说明文档。
