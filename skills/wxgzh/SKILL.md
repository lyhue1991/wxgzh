---
name: wxgzh
description: 微信公众号文章与贴图发布工具。使用 wxgzh CLI 将 Markdown 文章或图片+文案（贴图/图片消息）发布到公众号草稿箱，或按 media_id 原地更新已有草稿。触发场景：用户要发公众号文章、撰写公众号文章（按写作风格指引把握标题、结构、内容与结尾）、创作或发布公众号贴图/图片消息/小绿书（按贴图风格指引把握首图钩子、多图叙事、视觉卡片设计及短文案）、更新已有公众号草稿、配置公众号 AppID/AppSecret、生成封面图、Markdown 转 HTML、多账号管理。
---

# wxgzh

封装 `@lyhue1991/wxgzh` 命令行工具，用于微信公众号文章发布。

## 公众号文章写作风格指引

撰写公众号文章时，按以下四点把握写作风格：

1. **标题有钩子**
用数字钩子、悬念钩子、情绪钩子等技巧引起读者兴趣。

3. **结构有逻辑** 
按照主次、时间、空间等线索组织内容，使得文章结构清晰。

3. **内容有质量**
文章中要有金句、名场面、梗图、典型范例等读者容易传播、容易记住的内容。
强制约束: 一篇文章中至少要有一张图。

4. **结尾有互动**
结尾给出互动问题，引导读者结合个人经验进行评论。

## 公众号贴图创作风格指引

创作或发布公众号贴图（图片消息 / 小绿书，`wxgzh newspic`）时，把握以下核心要点，并在规划多图叙事、设计信息图卡片或编写 AI 生图提示词前，**先阅读 [references/newspic-style-guide.md](references/newspic-style-guide.md)**：

1. **首图吸睛，控制在黄金规格内**
   - 首图决定大部分点击与停留（且直接作为列表封面），推荐 `3:4` 竖版构图并把主标题放在中央安全区；
   - 标题硬限制 **≤ 32 字**（手机端建议 **≤ 20 字**），正文纯文本 **≤ 1000 字**，图片推荐 **3~9 张**（最多 20 张）。
2. **多图滑动叙事，每页只讲 1 个重点**
   - 按「封面（Hook）→ 铺垫/痛点（Setup）→ 分页核心（Core）→ 结尾互动（Ending）」组织多图，可在页末留翻页钩子；
   - 按场景选定叙事策略（故事驱动 / 干货密集 / 视觉优先）与 **12 种视觉风格 × 8 种布局 × 3 套配色**（详见 `references/newspic-style-guide.md`）。
3. **纯文本短文案配合互动**
   - 贴图不支持富文本 HTML，用短句、编号与空行分层，避免表格和代码块；结尾给出明确收藏或评论引导。
4. **AI 生成系列卡片铁律**
   - 先生成第 1 张作为视觉锚点，第 2~N 张均以第 1 张作为参考图传入以保证画风统一；文字错漏改提示词重生成，不直接在位图上覆盖打补丁。



## 核心能力

1. **一键发布文章** - Markdown → 公众号草稿箱
2. **原地更新草稿** - 通过 `--media-id` 更新已有文章或贴图草稿，不产生重复草稿
3. **发布贴图（图片消息）** - 图片/图片目录/Markdown → `newspic` 贴图草稿箱
4. **配置管理** - AppID/AppSecret 多账号配置
5. **封面生成** - 自动生成或自定义封面图
6. **格式转换** - Markdown → 公众号 HTML
7. **多账号支持** - 管理多个公众号账号

## 工作流程

### 发布文章到公众号

当用户表达发布文章意图时，按以下流程执行：

```
1. 检查安装 → 2. 检查配置 → 3. 发布文章
```

**Step 1: 检查是否安装 wxgzh**
```bash
command -v wxgzh
```
如果未安装，执行：
```bash
npm install -g @lyhue1991/wxgzh
```

**Step 2: 检查配置**
```bash
wxgzh config --list
```
如果未配置，询问用户提供：
- `AppID`（公众号开发接口管理中的 AppID）
- `AppSecret`（公众号开发接口管理中的 AppSecret）

然后执行（**必须同时指定公众号账号名**）：
```bash
wxgzh config --account 公众号名称1 --appid 你的AppID --appsecret 你的AppSecret
```

> ⚠️ 提醒用户：需要把本机公网 IP 加入公众号后台的 IP 白名单
> 查看公网 IP：访问 https://ip.sb/

**Step 3: 发布文章**
```bash
wxgzh article.md --author "文章作者姓名"
```

成功结果中的 `media_id` 是草稿唯一标识，请保存，后续更新复用。

### 更新已有草稿（不新建重复草稿）

当用户要修改已经推送过的草稿时，把原草稿的 `media_id` 传给 `--media-id`：
```bash
# 一键流程：重新转换、上传新图片/封面并更新原草稿
wxgzh article.md --media-id 草稿media_id

# 分步发布流程：复用已处理好的 HTML 与封面更新原草稿
wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg --media-id 草稿media_id

# 更新贴图（图片消息）草稿
wxgzh newspic note.md --media-id 草稿media_id
```

更新会替换标题、正文、摘要、评论开关和封面（贴图为图片列表），原 `media_id` 保持不变；不要省略 `--media-id`，否则会新建一篇重复草稿。

### 多账号管理

支持管理多个公众号账号：

```bash
# 添加第二个账号
wxgzh config --account 公众号名称2 --appid 另一个AppID --appsecret 另一个AppSecret

# 设置默认账号
wxgzh config --set-default-account 公众号名称1

# 列出全部账号
wxgzh config --list-accounts

# 发布时指定账号
wxgzh article.md --account 公众号名称2
```

## 常用命令

### 一键发布（完整流程）
```bash
wxgzh article.md --author 你的名字 --theme blue
```

### 分步执行
```bash
# 第1步：Markdown 转 HTML
wxgzh md2html --from article.md --to .wxgzh/article.html

# 第2步：修复 HTML 并上传图片
wxgzh fix .wxgzh/article.html

# 第3步：生成封面图
wxgzh cover --title "标题" --to .wxgzh/cover.jpg

# 第4步：发布草稿
wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg

# 如果要更新已有草稿，追加 --media-id
wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg --media-id 草稿media_id
```

### 仅转换格式（不上传图片）
```bash
wxgzh md2html --from article.md --to .wxgzh/article.html
wxgzh fix .wxgzh/article.html --no-upload
```

### 发布贴图（图片消息 / `newspic`，别名 `pic`）
```bash
# 指定图片或图片目录 + 标题和纯文本正文
wxgzh newspic --title "周末随手拍" --content "分享几张照片" --image ./1.jpg --image ./2.jpg
wxgzh newspic --title "周末随手拍" --content "分享几张照片" --images ./photos/

# 从 Markdown 自动提取标题、纯文本正文与图片
wxgzh newspic note.md

# 仅做本地解析和校验预览，不上传图片
wxgzh pic note.md --dry-run

# 更新已有贴图草稿
wxgzh newspic note.md --media-id 草稿media_id
```

## 完整参数说明

### 全局参数
- `--author <name>` - 作者名
- `--theme <theme>` - 主题样式（black/blue/brown/default/red）
- `--account <name>` - 指定公众号账号
- `--media-id <id>` - 更新指定 `media_id` 的已有草稿，而不是新建草稿
- `--cover <cover.jpg>` - 指定现成封面图；未传时默认自动生成
- `--no-cover` - 禁用自动封面生成；适合 front matter 已配置 cover 的场景
- `--digest <text>` - 覆盖文章摘要；未传时用正文二级标题自动拼接（不超过 120 个字）
- `--output-dir <dir>` - 中间产物输出目录
- `--enable-comment` - 为本次草稿开启评论（评论默认开启，仅用于覆盖账号的默认关闭设置）

### publish 命令
- `--article <file>` - HTML 正文路径（必填）
- `--cover <file>` - 封面图路径（必填）
- `--media-id <id>` - 更新指定 `media_id` 的已有草稿，而不是新建草稿
- `--account <name>` - 指定本次发布使用的公众号账号
- `--title <title>` - 覆盖标题
- `--author <name>` - 覆盖作者名
- `--digest <text>` - 文章摘要
- `--enable-comment` - 开启评论（评论默认开启，仅用于覆盖账号的默认关闭设置）

### cover 命令
- `--title <title>` - 封面标题
- `--author <name>` - 作者名
- `--background <file>` - 自定义背景图
- `--list` - 列出内置背景

### fix 命令
- `--account <name>` - 指定上传图片的账号
- `--no-upload` - 只修复结构，不上传图片
- `--cdn <url>` - 用 CDN 地址替换本地图片

### newspic 命令（别名 `pic`）
- `[markdown]` - 可选 Markdown 文件路径（用于提取标题、纯文本正文与图片）
- `--title <title>` - 贴图标题（≤ 32 字；超限直接报错）
- `--content <text>` - 贴图纯文本正文（≤ 1000 字；超限直接报错）
- `--image <path>` - 图片路径（可重复传入，支持本地路径或 URL）
- `--images <dir>` - 图片目录（按文件名自然顺序读取图片）
- `--media-id <id>` - 更新指定 `media_id` 的已有贴图草稿，而不是新建草稿
- `--account <name>` - 指定本次发布使用的公众号账号
- `--author <name>` - 覆盖作者名（≤ 16 字）
- `--enable-comment` / `--no-enable-comment` - 开启或关闭评论
- `--dry-run` - 仅做本地解析和校验并输出预览 JSON，不上传也不建草稿
- 图片数量支持 1 ~ 20 张；超过 9 张会输出警告提示但继续发布

## 注意事项

1. **IP 白名单** - 调用微信接口前，必须把本机公网 IP 加入公众号后台白名单
2. **配置文件位置** - `~/.config/wxgzh/wxgzh.json`
3. **中间产物** - 默认输出到文章同级目录的 `.wxgzh/` 文件夹
4. **多账号优先级** - 命令行 `--account` > front matter `account` > 环境变量 > 默认账号
5. **评论开关** - 新草稿默认开启评论；`wxgzh config --disable-comment` 可按账号默认关闭，之后用 `--enable-comment` 为单篇文章开启
6. **更新草稿** - 修改已推送草稿时使用 `--media-id`，避免重复创建；更新时会重新上传并替换封面或贴图图片

## 快速参考

```bash
# 查看帮助
wxgzh --help

# 配置管理
wxgzh config --list
wxgzh config --list-accounts
wxgzh config --list-themes
wxgzh config --account 公众号名称1 --appid xxx --appsecret xxx
wxgzh config --set-default-account 公众号名称1

# 一键发布
wxgzh article.md --author 你的名字 --theme blue --account 公众号名称1

# 原地更新已有草稿
wxgzh article.md --media-id 草稿media_id --account 公众号名称1
wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg --media-id 草稿media_id

# 分步执行
wxgzh md2html --from article.md --to .wxgzh/article.html
wxgzh fix .wxgzh/article.html --no-upload
wxgzh cover --title "标题" --to .wxgzh/cover.jpg
wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg

# 发布贴图（图片消息）
wxgzh newspic --title "周末随手拍" --content "分享几张照片" --images ./photos/
wxgzh newspic note.md --account 公众号名称1

# 更新已有贴图草稿
wxgzh newspic note.md --media-id 草稿media_id
```
