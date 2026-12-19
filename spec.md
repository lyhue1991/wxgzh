# wxgzh 规格说明

## 项目概述

`wxgzh` 是一个基于 Node.js + TypeScript 的命令行工具，用于把 Markdown 文章处理成微信公众号草稿。

当前已实现能力：

- Markdown 解析与 front matter 元数据提取。
- 主题 CSS 内联，生成适合微信公众号编辑器的 HTML。
- 修复正文中的图片与不兼容结构，并可上传正文图片到微信。
- 基于内置背景图或自定义背景图生成封面。
- 上传封面并创建微信公众号草稿。
- 支持传入 `media_id` 原地更新已有草稿（普通文章与贴图均支持），更新时不会新增重复草稿。
- 提供一键流程：`md2html -> fix -> cover -> publish`，传入 `--media-id` 时最后一步为更新草稿。
- 支持发布微信公众号贴图（图片消息 / `newspic`）草稿，支持本地图片、图片目录或 Markdown 文件输入。
- 支持在同一套用户配置中管理多个微信公众号账号，并在发布时按文章或命令选择目标账号。

---

## 运行环境

- Node.js >= 18
- 包管理器：`npm`
- 编译命令：`npm run build`
- 类型检查：`npm run typecheck`

---

## 命令设计

### 1. 根命令

```bash
wxgzh [article.md] [options]
```

传入 Markdown 文件后，会自动执行完整流程：

1. 转换 Markdown 为 HTML
2. 修复 HTML 并上传正文图片
3. 生成或使用现成封面
4. 发布为微信公众号草稿；传入 `--media-id` 时更新指定已有草稿

支持参数：

- `--theme <theme>`：覆盖主题名
- `--author <author>`：覆盖作者名
- `--account <name>`：指定本次发布使用的公众号账号名
- `--media-id <id>`：更新指定 `media_id` 的已有草稿，而不是新建草稿
- `--cover <cover.jpg>`：指定现成封面图
- `--no-cover`：禁用自动生成封面
- `--digest <digest>`：覆盖摘要；未传时由正文二级标题自动拼接，总长度不超过 120 个字
- `--output-dir <dir>`：指定中间产物输出目录
- `--enable-comment`：为本次草稿开启评论（评论默认开启，仅用于覆盖账号的默认关闭设置）

示例：

```bash
wxgzh article.md
wxgzh article.md --account 公众号名称1
wxgzh article.md --theme blue
wxgzh article.md --author "wxgzh" --digest "这是一篇摘要"
wxgzh article.md --cover ./cover.jpg
wxgzh article.md --no-cover
wxgzh article.md --media-id 草稿media_id
```

说明：

- 默认中间产物目录为文章同级的 `.wxgzh/`。
- 若未传 `--cover` 且未指定 `--no-cover`，会自动生成简易封面。
- 根命令会直接调用微信接口，因此要求已选中的账号已配置 `appid` 与 `appsecret`。
- 传入 `--media-id` 时，转换、图片上传与封面处理流程不变，最后调用 `draft/update` 原地替换该草稿的第 0 篇文章；`media_id` 不变。
- 账号选择顺序为：命令行 `--account` > front matter `account` > 环境变量 `WX_ACCOUNT` > 用户配置中的默认账号。

---

### 2. `config`

```bash
wxgzh config [options]
```

用于查看或更新用户级默认配置。

支持参数：

- `--account <name>`：指定要查看或修改的账号名
- `--appid <appid>`：为目标账号设置微信公众号 appid
- `--appsecret <appsecret>`：为目标账号设置微信公众号 appsecret
- `--author <author>`：为目标账号设置默认作者名
- `--default-theme <theme>`：为目标账号设置默认主题
- `--enable-comment`：为目标账号默认开启评论
- `--disable-comment`：为目标账号默认关闭评论
- `--set-default-account <name>`：设置默认账号
- `--remove-account <name>`：删除指定账号配置
- `--list`：查看当前账号或指定账号的生效配置
- `--list-accounts`：列出全部已配置账号
- `--list-themes`：列出可用主题
- `--clear`：清空用户级配置文件

示例：

```bash
wxgzh config --list
wxgzh config --list-accounts
wxgzh config --account 公众号名称1 --appid wx123 --appsecret abc123
wxgzh config --account 公众号名称2 --author "技术团队" --default-theme blue
wxgzh config --set-default-account 公众号名称1
wxgzh config --list-themes
wxgzh config --account 公众号名称1 --enable-comment
```

说明：

- 用户级配置文件路径为 `~/.config/wxgzh/wxgzh.json`。
- 配置文件支持多个账号，账号名由用户自定义，例如 `公众号名称1`、`公众号名称2`、`team-a`。
- **配置凭据时必须指定账号**：设置 `appid` 或 `appsecret` 时，必须同时通过 `--account` 指定目标账号名。
- 当执行写入类操作且未传 `--account` 时，默认作用于当前默认账号；若尚未设置默认账号，则首次新增账号时必须显式传入 `--account`。
- `config --list` 默认展示当前默认账号的生效配置；若同时传入 `--account`，则展示对应账号。
- 当前未实现项目级配置文件。
- 环境变量支持 `WX_ACCOUNT`、`WX_APPID`、`WX_APPSECRET`。

---

### 3. `md2html`

```bash
wxgzh md2html --from <input.md> --to <output.html> [options]
```

把 Markdown 转换为带内联样式前原始结构的 HTML，并写入元数据。

支持参数：

- `--from <input.md>`：输入 Markdown 文件路径
- `--to <output.html>`：输出 HTML 文件路径
- `--theme <theme>`：覆盖主题名
- `--author <author>`：覆盖作者名

示例：

```bash
wxgzh md2html --from article.md --to .wxgzh/article.html
wxgzh md2html --from article.md --to .wxgzh/article.html --theme blue
```

说明：

- 支持 front matter：`title`、`author`、`digest`、`theme`、`cover`、`enableComment`、`account`。
- 若 front matter 中未设置 `title`，会尝试使用正文第一个一级标题。
- 若 front matter 中未设置 `digest`，会优先使用二级标题以「；」拼接生成摘要，兜底为标题或默认摘要。
- 自动生成的摘要总长度不超过 120 个字（微信 `draft/add` 接口的限制）：按顺序保留放得下的完整二级标题，第一个标题就超长时才截断。用户显式指定的 `digest` 不做截断。
- 会记录源 Markdown 所在目录，用于后续解析相对图片路径。

---

### 4. `fix`

```bash
wxgzh fix <article.html> [options]
```

修复 HTML 中的图片与不兼容结构，并按需上传正文图片。

支持参数：

- `--account <name>`：指定上传正文图片时使用的公众号账号名
- `--no-upload`：只修复 HTML，不上传图片
- `--cdn <url>`：把本地图片路径替换为指定 CDN 地址

示例：

```bash
wxgzh fix .wxgzh/article.html
wxgzh fix .wxgzh/article.html --account 公众号名称1
wxgzh fix .wxgzh/article.html --no-upload
wxgzh fix .wxgzh/article.html --cdn https://cdn.example.com
```

当前行为：

- 移除 `<script>`、`<iframe>` 标签。
- 为图片补充适合微信正文的内联样式。
- 若开启上传，会把非微信 CDN 图片上传到微信素材接口。
- 若指定 `--cdn` 且未上传，则把本地图片替换为 CDN 地址。
- 若需要上传图片，账号选择顺序同根命令：`--account` > HTML 元数据中的 `account` > `WX_ACCOUNT` > 默认账号。

---

### 5. `cover`

```bash
wxgzh cover [options]
```

生成公众号封面图。

支持参数：

- `--background <pic.jpg>`：指定自定义背景图
- `--title <title>`：封面标题
- `--author <author>`：作者名
- `--to <cover.jpg>`：输出文件路径
- `--list`：列出全部内置背景图名称

示例：

```bash
wxgzh cover --list
wxgzh cover --title "我的文章" --to .wxgzh/cover.jpg
wxgzh cover --title "我的文章" --background ./bg.jpg --to .wxgzh/cover.jpg
```

说明：

- 未指定 `--background` 时，会自动随机选取 `assets/backgrounds/` 中的内置背景图。
- 若内置背景图目录为空，则退化为渐变底色封面。
- 当前封面生成基于 `sharp` + SVG 叠字实现，不依赖 `canvas` 或本地字体目录。

---

### 6. `publish`

```bash
wxgzh publish --article <article.html> --cover <cover.jpg> [options]
```

把 HTML 正文与封面图提交到微信公众号草稿箱。

支持参数：

- `--article <article.html>`：正文 HTML 路径
- `--cover <cover.jpg>`：封面图路径
- `--account <name>`：指定本次发布使用的公众号账号名
- `--media-id <id>`：更新指定 `media_id` 的已有草稿，而不是新建草稿
- `--title <title>`：覆盖标题
- `--author <author>`：覆盖作者名
- `--digest <digest>`：覆盖摘要
- `--enable-comment`：开启评论（评论默认开启，仅用于覆盖账号的默认关闭设置）

示例：

```bash
wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg
wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg --account 公众号名称1
wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg --title "新的标题"
wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg --media-id 草稿media_id
```

说明：

- 会先上传封面图，再创建草稿；传入 `--media-id` 时改为更新指定草稿，复用原草稿 ID，并用新上传的封面替换原封面。
- 标题、作者、摘要、评论开关都支持命令参数覆盖 HTML 元数据与默认配置；更新时也会按这些规则重新计算并写入草稿。
- 账号选择顺序为：命令行 `--account` > HTML 元数据中的 `account` > 环境变量 `WX_ACCOUNT` > 用户配置中的默认账号。

---

### 7. `newspic`（别名 `pic`）

```bash
wxgzh newspic [markdown.md] [options]
```

发布微信公众号贴图（图片消息 / `article_type: "newspic"`）草稿，支持本地图片、图片目录或 Markdown 文件。

支持参数：

- `[markdown]`：可选 Markdown 文件路径；用于自动提取标题、正文纯文本与图片
- `--title <title>`：贴图标题（不超过 32 个字）；未传 Markdown 时必填
- `--content <text>`：贴图正文纯文本（不超过 1000 个字）；传入后覆盖 Markdown 正文
- `--image <path>`：图片路径（支持本地路径或 URL，可重复传入）
- `--images <dir>`：图片目录路径（自动按文件名自然排序读取目录中的图片）
- `--account <name>`：指定本次发布使用的公众号账号名
- `--media-id <id>`：更新指定 `media_id` 的已有贴图草稿，而不是新建草稿
- `--author <author>`：覆盖作者名（不超过 16 个字）
- `--enable-comment`：开启评论
- `--no-enable-comment`：关闭评论
- `--dry-run`：仅做本地解析与校验并输出预览 JSON，不上传图片也不创建草稿

示例：

```bash
wxgzh newspic --title "周末随手拍" --content "分享几张照片" --image ./1.jpg --image ./2.jpg
wxgzh newspic --title "周末随手拍" --content "分享几张照片" --images ./photos/
wxgzh newspic note.md
wxgzh newspic note.md --images ./photos/ --account 公众号名称1
wxgzh newspic note.md --media-id 草稿media_id
wxgzh pic --title "预览" --content "校验内容" --images ./photos/ --dry-run
```

说明：

- 贴图无需生成封面图，也不使用富文本 HTML；上传的每张图片都会调用 `material/add_material?type=image` 获取永久素材 `media_id`。
- 传入 `--media-id` 时，会上传新的贴图图片素材，并通过 `draft/update` 替换指定已有贴图草稿的内容与图片列表。
- 若同时传入 `--images` 或 `--image` 与 `[markdown]`，优先使用命令行传入的图片列表。
- 标题（≤ 32 字）、正文（≤ 1000 字）、作者（≤ 16 字）及图片张数（1 ~ 20 张）超过限制时直接校验报错。
- 图片张数超过 9 张且不超过 20 张时允许创建草稿，同时输出 `warn` 提示（部分后台或客户端界面可能推荐 9 张以内）。
- 账号选择顺序同根命令：`--account` > front matter 中的 `account` > 环境变量 `WX_ACCOUNT` > 默认账号。

---

### 8. `examples`

```bash
wxgzh examples
```

打印常用示例命令。

---

## Front Matter

当前支持的 front matter 字段：

```yaml
---
title: 我的文章标题
author: wxgzh
digest: 文章摘要
theme: default
account: 公众号名称1
cover: ./cover.jpg
enableComment: true
---
```

字段说明：

- `title`：文章标题
- `author`：作者名
- `digest`：摘要
- `theme`：主题名
- `account`：目标公众号账号名，用于选择配置文件中的某个账号
- `cover`：封面图相对或绝对路径
- `enableComment`：是否开启评论

---

## 配置文件

用户级配置文件路径：

```text
~/.config/wxgzh/wxgzh.json
```

配置格式：

```json
{
  "currentAccount": "公众号名称1",
  "accounts": {
    "公众号名称1": {
      "appid": "wx1234567890abcdef",
      "appsecret": "1234567890abcdef1234567890abcdef",
      "author": "wxgzh",
      "defaultTheme": "default",
      "enableComment": true
    },
    "公众号名称2": {
      "appid": "wxabcdef1234567890",
      "appsecret": "abcdef1234567890abcdef1234567890",
      "author": "备用号",
      "defaultTheme": "blue",
      "enableComment": false
    }
  }
}
```

环境变量：

- `WX_ACCOUNT`
- `WX_APPID`
- `WX_APPSECRET`

说明：

- `currentAccount` 表示默认账号名。
- `accounts` 以账号名为 key，保存每个公众号各自的凭据与默认发布参数。
- `config --list` 输出的是当前账号或指定账号的生效配置。
- 若同时设置 `WX_APPID` 与 `WX_APPSECRET`，则它们会覆盖所选账号中的凭据，仅对当前进程生效。
- `appsecret` 在输出时会自动脱敏。
- 微信 access token 会额外缓存到 `~/.config/wxgzh/token.<appid>.json`。
- 配置文件与 token 缓存文件都包含密钥，写入时权限固定为 `600`（仅当前用户可读写）。

### 账号解析规则

- 需要访问微信接口的命令包括根命令、`fix`（上传图片时）与 `publish`。
- 账号名优先级：命令行 `--account` > front matter / HTML 元数据中的 `account` > 环境变量 `WX_ACCOUNT` > `currentAccount`。
- 账号凭据来源：若环境变量同时提供 `WX_APPID` 与 `WX_APPSECRET`，优先使用环境变量；否则读取已选中账号的配置。
- 若最终仍无法确定账号或缺少凭据，命令应报错，并给出明确提示，例如“未找到公众号账号 公众号名称1 的 appsecret 配置”。

---

## 技术栈

### 运行时依赖

| 包名 | 用途 |
|------|------|
| `@css-inline/css-inline` | CSS 内联到 HTML |
| `axios` | 微信接口与远程资源请求 |
| `cheerio` | HTML 结构处理 |
| `commander` | CLI 框架 |
| `dotenv` | 环境变量加载 |
| `form-data` | 上传微信素材 |
| `gray-matter` | front matter 解析 |
| `highlight.js` | 代码高亮 |
| `markdown-it` | Markdown 渲染 |
| `markdown-it-mathjax3` | 数学公式渲染 |
| `mathjax` | MathJax 支持 |
| `opentype.js` | 封面图字体渲染 |
| `sharp` | 封面图生成 |

### 开发依赖

| 包名 | 用途 |
|------|------|
| `typescript` | TypeScript 编译 |
| `@types/node` | Node.js 类型定义 |
| `@types/markdown-it` | MarkdownIt 类型定义 |
| `vitest` | 测试框架 |
| `eslint`、`@eslint/js`、`typescript-eslint` | Lint |

说明：

- 测试命令为 `npm test`，Lint 命令为 `npm run lint`。
- `vitest` 固定在 3.x、`eslint` 固定在 9.x：这是仍支持 Node 18 的最后一个大版本。

---

## 项目结构

```text
wxgzh/
├── AGENTS.md
├── assets/
│   └── backgrounds/              # 内置封面背景图
├── bin/
│   └── wxgzh.js                  # CLI 启动入口
├── dist/                         # 编译产物
├── src/
│   ├── cli/
│   │   ├── config.ts             # config 命令
│   │   ├── cover.ts              # cover 命令
│   │   ├── fix.ts                # fix 命令
│   │   ├── index.ts              # 根命令与子命令注册
│   │   ├── md2html.ts            # md2html 命令
│   │   ├── newspic.ts            # newspic（贴图）命令
│   │   └── publish.ts            # publish 命令
│   ├── core/
│   │   ├── converter.ts          # Markdown -> HTML 与样式内联
│   │   ├── cover.ts              # 封面图生成
│   │   ├── fixer.ts              # HTML 修复与图片处理
│   │   ├── newspic.ts            # 贴图内容解析、校验与发布
│   │   ├── parser.ts             # Markdown 与 front matter 解析
│   │   ├── themes.ts             # 主题发现与校验
│   │   └── wechat.ts             # 微信 API 封装
│   ├── types/
│   │   └── markdown-it-mathjax3.d.ts
│   ├── types.ts                  # 共享类型定义
│   └── utils/
│       ├── config.ts             # 用户配置管理
│       ├── fs.ts                 # 文件工具
│       ├── logger.ts             # 日志输出
│       └── tls.ts                # TLS 兼容处理
├── styles/
│   ├── black.css                 # 默认主题
│   ├── blue.css                  # 其他主题
│   ├── brown.css
│   ├── default.css
│   ├── red.css
│   └── custom.css                # 自定义覆盖样式
├── package.json
├── package-lock.json
├── spec.md
├── test_article1.md
├── test_article2.md
├── tests/                        # Vitest 测试
├── tsconfig.json
├── tsconfig.test.json
└── eslint.config.mjs
```

---

## 微信接口

当前实际使用的微信接口如下。

### 1. 获取 Access Token

```http
GET https://api.weixin.qq.com/cgi-bin/token
```

查询参数：

- `grant_type=client_credential`
- `appid=<APPID>`
- `secret=<APPSECRET>`

### 2. 上传正文图片

```http
POST https://api.weixin.qq.com/cgi-bin/media/uploadimg
```

### 3. 上传封面图 / 贴图图片素材

```http
POST https://api.weixin.qq.com/cgi-bin/material/add_material
```

查询参数：

- `type=thumb`（封面图）或 `type=image`（贴图图片永久素材）

### 4. 创建草稿

```http
POST https://api.weixin.qq.com/cgi-bin/draft/add
```

普通文章（`news`）请求体核心字段：

```json
{
  "articles": [
    {
      "title": "标题",
      "author": "作者",
      "digest": "摘要",
      "content": "HTML 内容",
      "thumb_media_id": "封面 media_id",
      "need_open_comment": 1,
      "only_fans_can_comment": 0
    }
  ]
}
```

贴图（`newspic`）请求体核心字段：

```json
{
  "articles": [
    {
      "article_type": "newspic",
      "title": "标题",
      "author": "作者",
      "content": "纯文本内容",
      "need_open_comment": 1,
      "only_fans_can_comment": 0,
      "image_info": {
        "image_list": [
          { "image_media_id": "图片永久素材 media_id" }
        ]
      }
    }
  ]
}
```

### 5. 修改草稿

```http
POST https://api.weixin.qq.com/cgi-bin/draft/update
```

请求体核心字段（`articles` 为单个文章对象，`index` 固定为 `0`，因为 `wxgzh` 每篇草稿只包含一篇文章）：

```json
{
  "media_id": "待更新草稿的 media_id",
  "index": 0,
  "articles": {
    "title": "标题",
    "author": "作者",
    "digest": "摘要",
    "content": "HTML 内容",
    "thumb_media_id": "新封面 media_id",
    "need_open_comment": 1,
    "only_fans_can_comment": 0
  }
}
```

- 普通文章与贴图（`newspic`）共用该接口；贴图的 `articles` 结构同 `draft/add` 中的贴图对象。
- 更新成功后原 `media_id` 保持不变。
- 更新前会校验 `media_id` 非空，并复用与创建草稿相同的字段组装与贴图图片数量校验逻辑。

---

## 当前行为说明

### HTML 处理

- 使用 `markdown-it` 渲染 Markdown。
- 使用 `highlight.js` 处理代码块高亮。
- 使用 `markdown-it-mathjax3` + `mathjax` 处理数学公式。
- 使用 `@css-inline/css-inline` 把主题 CSS 与补充样式内联到最终 HTML。
- 会标准化图片、表格、引用块等结构，以适配微信公众号。

### 图片处理

- 支持本地图片与远程图片。
- 相对图片路径会基于源 Markdown 所在目录解析。
- 正文图片上传后会替换为微信返回的 CDN 地址。

### 封面生成

- 优先使用命令行传入的背景图。
- 未传背景图时，从 `assets/backgrounds/` 中随机选择。
- 若没有可用背景图，使用内置渐变背景兜底。


---

## 常用验证命令

```bash
npm run typecheck
npm run lint
npm test
npm run build
node dist/cli/index.js --help
node dist/cli/index.js --version
node dist/cli/index.js config --help
node dist/cli/index.js md2html --help
node dist/cli/index.js fix --help
node dist/cli/index.js cover --help
node dist/cli/index.js publish --help
node dist/cli/index.js newspic --help
```
