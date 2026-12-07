# Almanac Cloud MCP（Cloudflare Workers 24/7 版）

免费托管在 Cloudflare 全球边缘节点上的 **远程 HTTPS MCP（Streamable HTTP）**，完全不依赖 Mac 开机，24 小时在线直连你的 **GitHub 私有 Gist**，与手机端 **Almanac PWA** 实时互通。

## 1. 三步部署（约 2 分钟，永久免费额度）

在终端进入本目录：

```bash
cd mcp-worker

# 第 1 步：登录你的 Cloudflare 账号（会自动打开浏览器授权）
npx wrangler login

# 第 2 步：加密写入两个密钥（绝不会进入代码库）
npx wrangler secret put ALMANAC_GITHUB_TOKEN   # 填入你的 ghp_ 开头、含 gist 权限的 Classic Token
npx wrangler secret put MCP_SECRET             # 自己设一个随机长密码（用于保护你的 MCP 地址）

# 第 3 步：一键部署上线
npx wrangler deploy
```

部署完成后会得到一个专属地址，例如：
`https://almanac-mcp.<你的子域>.workers.dev`

## 2. 接入各客户端（一处部署，全端通用）

### Antigravity（`~/.gemini/config/mcp_config.json`）

```json
{
  "mcpServers": {
    "almanac": {
      "url": "https://almanac-mcp.<你的子域>.workers.dev/mcp/<你的MCP_SECRET>"
    }
  }
}
```

### Claude / ChatGPT（远程 MCP / Custom Connector）
- URL 填：`https://almanac-mcp.<你的子域>.workers.dev/mcp/<你的MCP_SECRET>`
- （或 URL 填 `/mcp` 并在认证头里填 `Authorization: Bearer <你的MCP_SECRET>`）

### iPhone 快捷指令（兼容 Gemini App 一键采集）
- URL：`https://almanac-mcp.<你的子域>.workers.dev/capture/<你的MCP_SECRET>`
- 方法：`POST`
- 请求体（JSON）：`{ "text": "剪贴板或分享内容", "type": "thought" }`（`type` 也可填 `experience`）
