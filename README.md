# dsh-file-preview

点击模型产出文件，直接在页面侧边栏预览 —— [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web 双面插件（host + client）。

DeepSeek Harness 聊天中每轮对话结束后的「产物」芯片默认用外部程序打开文件。本插件把它升级为**页内右侧停靠预览面板**：点击产物芯片或结尾正文中的行内代码文件引用，文件内容直接出现在页面右侧，不遮挡对话、不切换窗口。

## 功能

- **产物行**（`conversation.chat.turnTail`）：每轮对话成功产出/修改的文件渲染为带 👁 图标的芯片，点击即在页面右侧弹出预览面板
- **行内引用**（`chatFileMentions`）：结尾正文里以行内代码写的文件引用（如 `out/report.html`）同样点击即预览
- **侧边栏预览面板**：停靠页面右侧，不遮挡对话，聊天区保持可交互；Esc 或关闭按钮收起
- **多种格式**：
  - 图片（PNG/JPEG/GIF/WebP/SVG/AVIF…）
  - 音频 / 视频（原生播放器）
  - PDF（内嵌 iframe）
  - HTML（沙箱 iframe，不执行脚本）
  - Markdown（内置安全渲染：标题/列表/引用/代码块/链接/图片/GFM 表格）
  - 纯文本 / 代码 / JSON / CSV / YAML / 日志（等宽字体）
  - 二进制或超大文件（> 4 MB）给出提示，并提供「在外部打开」
- **面板操作**：多文件时「上一个 / 下一个」切换、文件大小与完整路径显示、在外部打开、刷新式重新打开
- **多语言**：中英文界面文案随 Harness 语言设置
- **模型提示语**：注册 `ui:file-preview-references` 提示语，引导模型用规范的行内代码格式引用产出文件

## 安装

### 从 GitHub 安装（推荐）

```sh
cd $HOME/.dsh/profiles/web
pnpm add "github:qqsg3357/dsh-file-preview"   # 仓库自带构建产物，开箱即用
```

然后编辑 `$HOME/.dsh/profiles/web/cordis.patch.yml`，追加：

```yaml
# 用页面内预览取代内置的“外部打开”产物行
- id: ui-deliverables
  disabled: true
- insert:
    - id: file-preview
      name: 'dsh-file-preview'
```

保存后 patch 会被运行中的服务器热应用；刷新一次浏览器页面即可。若仍未生效，重启 `dsh web`。

### 本地 link 安装（开发）

```sh
git clone https://github.com/qqsg3357/dsh-file-preview.git
cd $HOME/.dsh/profiles/web
pnpm add "<本地路径>/dsh-file-preview"
```

## 使用

1. 让模型生成或修改文件（例如「写一个 `out/report.html` 报告」）。
2. 回复下方出现「产物」行；点击任意芯片，右侧滑出预览面板。
3. 点击正文中形如 `out/report.html` 的行内代码引用，同样打开预览。
4. Esc 或右上角「关闭」收起面板。

## 原理

```
浏览器                             Node (dsh web)
──────                             ─────────────
产物行 / 行内引用 (client.tsx)
   │ 点击 → previewBus.open()
   ▼
shell.overlay 侧边面板
   │ fetch /preview/file?path=…&cwd=…
   ▼                                 读取工作区文件（realpath 包含校验）
JSON { text | base64, mediaType } ◄── 文本 / 二进制检测、>4MB 仅元数据
```

- **host 侧**（`src/index.ts`）：
  - 注册 `/preview/file` HTTP 路由：按会话 `cwd` 做 realpath 包含校验后读取文件，返回 JSON（文本或 base64）；目录、越界、缺失分别返回 400/403/404；超过 4 MB 仅返回元数据
  - 通过 `ctx.systemPrompt.section` 注册 `ui:file-preview-references` 模型提示语
- **client 侧**（`src/client.tsx`）：
  - `conversationEvents` 定义累积每轮成功产出的文件路径 —— 与官方 `dsh-client-ui-deliverables` 相同的词汇表（diff 卡 / `kind: "edit"` 通用卡的 `locations`），按渲染意图而非工具名识别
  - `conversation.chat.turnTail` chain 条目（priority -1）渲染产物芯片
  - `shell.overlay` 注册右侧停靠预览面板（该层位于各列之上且按需接管指针事件，故不破坏左侧栏与工具详情列）
  - `chatFileMentions` 服务把行内代码引用解析为预览打开动作

本插件**取代**内置的 `ui-deliverables`（安装时禁用该行），因此产物行、行内引用与系统提示语只有这一份实现，行为完全一致可控。

## 项目结构

```
dsh-file-preview/
├── src/
│   ├── index.ts        # host 侧：/preview/file 路由 + 模型提示语
│   └── client.tsx      # client 侧：产物行、侧边预览面板、行内引用、Markdown 渲染
├── scripts/
│   ├── build.mjs       # esbuild 构建（产出 lib/index.js 与 lib/client.js）
│   ├── smoke.mjs       # 离线冒烟测试（改完必跑，防坏 bundle 打挂页面）
│   └── restart-server.ps1  # 延迟 45s 的自助重启脚本（仅 host 侧改动需要）
├── lib/                # 构建产物（随仓库提交，保证 pnpm add github:… 开箱即用）
└── package.json        # dsh.client 声明 + prepare 构建钩子
```

## 开发

```sh
corepack pnpm install
corepack pnpm run build      # 产出 lib/index.js 与 lib/client.js（改动后请一并提交）
node scripts/smoke.mjs       # 离线冒烟测试（每次改动后必跑）
```

热更新行为（实测于 web profile）：

- **client 侧改动**：重新 build 后无需任何操作 —— 运行中的服务器每 500ms 轮询插件 bundle，变化通过 HMR 自动在浏览器重载本插件（若未自动更新，手动刷新一次）
- **`cordis.patch.yml` 改动**：CLI 启动时挂载用户 patch 文件监视器，保存后热生效（本插件安装时即靠它免重启加载）
- **host 侧改动**（`src/index.ts`）：已加载的模块不会被替换，需重启 `dsh web`

## 安全说明

- `/preview/file` 按请求携带的会话 `cwd` 做 realpath 包含校验：越界 403、缺失 404、目录 400
- 信任模型与内置 `host.openPath` 一致（回环浏览器）；服务器默认仅绑定 `127.0.0.1`
- Markdown 预览为「转义先行」的安全子集，不支持原始 HTML；HTML 预览运行在无脚本权限的沙箱 iframe 中
- 文件内容按需读取，不做任何落盘缓存；响应带 `no-store`

## 已知限制

- 仅同源部署可用（面板从 `location.origin` 取文件）；独立前端源的远程部署暂不支持
- 超大文件（> 4 MB）不传输内容，只提示在外部打开
- 目录不支持预览；Markdown 不支持原始 HTML、任务列表与嵌套表格
- 侧边面板目前为固定宽度（480px）覆盖层，不参与布局列宽计算

## Roadmap

- [ ] 面板宽度拖拽调整
- [ ] 目录浏览与目录内文件切换
- [ ] 代码语法高亮
- [ ] 远程部署的鉴权取数方案

## License

MIT
