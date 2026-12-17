# dsh-gptln 🐉

一只住在 DeepSeek Harness（DSH）里的**白龙娘**桌面宠物。傲娇又可爱，爱吐槽住在旁边的大肥鱼（dsh-pet），闲不住就溜达两圈，乐意陪你唠两句。

[![npm](https://img.shields.io/npm/v/dsh-gptln)](https://www.npmjs.com/package/dsh-gptln)
[![license](https://img.shields.io/npm/l/dsh-gptln)](./LICENSE)

## 特性

- 🐉 **独立桌宠**：透明置顶的 Electron 桌面窗口，与 DSH 界面分离，可拖拽、点击、右键
- 💬 **傲娇人设对话**：内置白龙娘人设，支持碎碎念、开场白、闲聊（Ollama 本地模型）
- 🐟 **和大肥鱼互动**：能转头去跟 dsh-pet（大肥鱼）搭话
- ✨ **变身**：冰蓝群星爆发特效 + 放大，几秒后自动变回
- 🚶 **闲逛 & 瞬步**：待机时随机走路或「咻」一下瞬移，各带对应动画
- 🏠 **回到角落**：一键回出生点

## 安装

在 DSH 中通过 npm 安装：

```bash
npm install dsh-gptln
```

或直接编辑 `~/.dsh/profiles/desktop/package.json`，在 `dependencies` 加 `"dsh-gptln": "^0.1.0"`，并在 `dsh.profile.bundles` 数组里加 `"dsh-gptln"`，然后重启 DSH。

> 本地开发时也可用 `file:` 引用：`"dsh-gptln": "file:./dsh-gptln"`。

## 使用

白龙娘出现在桌面后：

| 操作 | 效果 |
|---|---|
| 左键点击 | 戳一戳，碎碎念 |
| 按住拖拽 | 移动位置 |
| 右键 | 打开菜单 |
| 菜单 · 和大肥鱼聊聊天 | 触发和大肥鱼的对话 |
| 菜单 · 对话 | 打开输入框闲聊 |
| 菜单 · 变身 | 群星爆发变身（约 4.5s 后自动变回） |
| 菜单 · 走两步 / 瞬步 | 手动测试移动效果 |
| 菜单 · 回到角落 | 回右下角出生点 |

## 依赖

- **Ollama 本地模型**（默认 `qwen3.5:4b`，端口 `11434`）用于生成台词
  - 可用环境变量 `DSH_GPTLN_MODEL` 覆盖模型名
- 其余能力（webServer、路径解析、Electron）由 DSH 宿主提供

## 配置

默认配置在 `assets/config/config.jsonc`，用户层覆盖在 `~/.dsh/dsh-gptln/main-config.jsonc`。

## 接口

宿主半侧通过 `webServer` 提供 `/dsh-gptln-7340/*` 路由：

- `GET /health` — 健康检查
- `GET /config` — 读取配置
- `GET /opening` — 随机开场白
- `GET /whisper` — 碎碎念一句
- `POST /chat` — 对话（`{ text, history }`）
- `POST /chat-fish` — 和大肥鱼对话
- `GET /pic/<name>` — 素材静态文件

## 许可

- **代码**：MIT License（见 [LICENSE](./LICENSE)）
- **素材**：白龙娘立绘（`assets/pic/*`）**保留原版权**，发布前请确认素材来源与授权，避免侵权
