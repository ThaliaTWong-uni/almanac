# Meridian · iPhone 纯本地安装指南（GitHub Pages，零服务器、永不过期）

`docs/` 目录是一个**100% 纯前端本地离线 PWA**——所有聊天、经历、思绪、信念和 API Key 都只存在你自己的手机本地浏览器里，不需要任何后端服务器。

---

## 第 1 步：推送到 GitHub

在 GitHub 新建一个仓库（例如 `meridian`，免费版 GitHub Pages 需设为 Public；仓库里只有纯界面代码，不包含你的任何个人数据或 API Key），在 Mac 终端运行：

```bash
cd /Users/universeend/.gemini/antigravity/scratch/mirror-os
git init
git add .
git commit -m "Meridian iOS PWA"
git branch -M main
git remote add origin https://github.com/<你的用户名>/meridian.git
git push -u origin main
```

---

## 第 2 步：开启 GitHub Pages（10 秒）

1. 打开你的 GitHub 仓库 → **Settings → Pages**；
2. **Source** 选 `Deploy from a branch`；
3. **Branch** 选 `main`，文件夹选 **`/docs`**，点击 **Save**；
4. 等约 30 秒，页面上方会出现你的专属网址：`https://<你的用户名>.github.io/meridian/`。

---

## 第 3 步：安装到 iPhone 主屏幕

1. 用 iPhone **Safari** 打开 `https://<你的用户名>.github.io/meridian/`；
2. 点击底部中间的 **「分享」** 按钮 → 选择 **「添加到主屏幕」** → 点右上角「添加」；
3. 回到桌面，点击 **Meridian** 图标全屏打开；
4. 点右上角 **`⚙`**，填上你的 DeepSeek API Key（默认地址 `https://api.deepseek.com`，模型 `deepseek-flash`），点「保存设置」即可随时使用！

> **想把昨晚在电脑上聊的数据迁到手机？**
> 在电脑版 `http://127.0.0.1:3456/` 点右上角 `⚙ → JSON` 导出备份，隔空投送（AirDrop）到 iPhone，再在手机版 Meridian 里点 `⚙ → 导入 JSON` 即可一键恢复。
