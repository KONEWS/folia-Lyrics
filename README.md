# folia-Lyrics

让你喜欢的播放器，配上一个好看的桌面歌词窗口。

folia-Lyrics 基于 [Folia](https://github.com/chthollyphile/folia-major) 的歌词渲染器，0.5.9 包含 19 种动态歌词样式，包括米偌 Miro、调谐 Tune、花火 Hanabi、町景 Machi、雾笺 Nebbia 和隐喻 Metaphor，另有静止样式。你照常用椒盐音乐、网易云音乐、QQ 音乐、foobar2000 或浏览器听歌，它通过 Windows 媒体会话读取歌曲和播放进度，把歌词放在独立窗口里。

**它本身不播放音乐。** 暂停、继续和切歌会交给当前绑定的播放器执行；播放器能否被识别、进度是否准确，取决于它向 Windows 提供的媒体会话信息。

## 听歌时能做什么

窗口可以置顶，也可以全屏。喜欢桌面背景的话，可以打开透明背景；想专心看歌词，就隐藏控制栏，或让窗口在闲置后自动进入沉浸模式。鼠标移到顶部或底部，能分别唤出对应的控件。

界面会从歌曲封面中取色，让玻璃控制栏、进度频谱和歌词动效使用同一套配色。想换个感觉，可以点顶栏的“刷新主题色”。底部频谱跟随 Windows 默认输出设备的声音变化。

0.5.0 沿用 0.4.40 的播放器来源切换与歌词更新改进：从首页或设置启动音乐软件后会自动跟随该应用，切换时保留有效画面并丢弃过期读取；同曲歌词替换成功后再整体更新，快速切歌时也能平稳衔接。启动播放器时歌词窗口会临时前置，商店应用图标更清晰，标题栏可直接打开播放器列表。暂停时的进度同步和连接错误提示也更加稳定。

此前版本还加入了全屏沉浸控件、播放器快捷启动、统一设置面板、歌词时间校准，以及降低后台声音采集和空闲动画开销等改进。各版本详情见[桌面变更记录](https://github.com/KONEWS/folia-Lyrics/blob/desktop-v0.5.9/CHANGELOG-DESKTOP.md)。

歌词会优先从本地查找，没有本地歌词时优先在线匹配 QQ 音乐，再使用酷狗、网易云和 LRCLIB 回退。没找到合适的版本时，可以手动选择搜索结果，或加载自己的歌词文件。

- 支持音乐内嵌歌词和本地 `.lrc`、`.yrc`、`.qrc`、`.ttml`、`.fia` 文件。在线酷狗 KRC 由适配层解码，本地加密容器需要先转换。
- 在线歌词有本地缓存，减少同一首歌的重复请求。
- 逐字时间轴可来自歌词文件。对于逐行歌词，编辑器会估算词块时间，方便逐词校准。
- 暂停时保持当前播放器绑定，方便继续播放和切歌。

## 先用起来

面向 Windows 11 x64。原生亚克力效果需要 Windows 11 22H2（22621）或更新版本，并开启系统透明效果；不满足条件时，界面会使用回退效果。

当前版本是 [0.5.9](https://github.com/KONEWS/folia-Lyrics/releases/tag/desktop-v0.5.9)，独立程序为 `FoliaLyrics-0.5.9-win-x64.exe`。更新时先从托盘退出旧版。运行程序后，再打开播放器播放一首歌。也可以先确认添加发现的音乐软件，再点击首页图标启动播放器。运行界面需要 Microsoft Edge WebView2 Runtime，程序自带 .NET 运行时。

直接下载：[Windows x64 EXE](https://github.com/KONEWS/folia-Lyrics/releases/download/desktop-v0.5.9/FoliaLyrics-0.5.9-win-x64.exe) · [SHA-256 校验文件](https://github.com/KONEWS/folia-Lyrics/releases/download/desktop-v0.5.9/SHA256SUMS.txt)。

0.5.9 新增「米偌」和 FIA 歌词编辑器。雾笺支持直接手写，莫奈切歌时换封面更平稳。详见[上游同步记录](https://github.com/KONEWS/folia-Lyrics/blob/desktop-v0.5.9/docs/UPSTREAM-SYNC.md)。

0.5.8 新增「调谐」歌词样式、雾笺雪夜街道和漫游 ASCII 背景。进度条可以标出 TTML 歌词中的首个副歌。本地歌词支持以毫秒计时的 ID3 SYLT 标签。

0.5.7 新增隐喻样式和「湮灭对撞」节拍效果，改进封面取色及行级 TTML 扫字，并修复图片子窗口按 Esc 时连带关闭设置窗口的问题。新样式支持搜索、随机候选和视觉配置备份。

0.5.3 内置 HarmonyOS Sans SC 字体，更新演示歌词，修正窄窗口换行与快捷参数滑块。0.5.2 包含 16 种动态样式，新增町景与雾笺；歌词样式设置左侧为实时画面，右侧为紧凑的静态样式小图和参数。

窗口没显示歌词时，先确认选中了正在播放的播放器，再尝试重新匹配或加载本地歌词。某些播放器没有公开媒体会话，或没有提供完整进度，这种情况下自动同步会受到限制。

### 常用操作

以下播放快捷操作在歌词窗口获得焦点时生效：

| 操作 | 效果 |
| --- | --- |
| 空格 | 暂停 / 继续 |
| ← / → | 上一首 / 下一首 |
| 鼠标后退 / 前进侧键 | 上一首 / 下一首 |
| 在歌词区域滚动滚轮 | 调整系统音量，每档 2 个百分点 |
| Esc | 退出全屏，或在窗口模式下关闭设置、退出沉浸 |
| Ctrl + Alt + L | 解除鼠标穿透并恢复操作 |

输入框、设置面板和下拉菜单保留各自的键盘与滚动操作。开启鼠标穿透后，也可以双击托盘图标恢复交互。设置里可以选择让关闭按钮将程序最小化到任务栏；托盘“退出”和 Alt+F4 仍会退出程序。

## 使用米偌和 FIA 歌词编辑器

- 顶栏的「歌词样式」新增「米偌」。可在纸面和雪夜之间切换，也可以把译文放到主行手写。雾笺新增「直接手写」。
- 打开「歌词设置 → 歌词同步 → 编辑当前歌词」，选中整句或词块，拖动两端校时，或输入毫秒数。还可以修改原文、译文和单个词块。「另存为 .fia」只保存副本，「另存并应用」会把新文件绑定给当前歌曲。
- 单独改文件时，选择「歌词设置 → 本地歌词库 → 编辑外部 FIA 文件」。独立编辑不会改变当前歌曲的绑定。

试听和单句循环需要外部播放器支持定位。未连接播放器也可以编辑和保存。详见[桌面版说明](https://github.com/KONEWS/folia-Lyrics/blob/desktop-v0.5.9/README-DESKTOP.md)。

## 从源码构建

2026-10-25 预览版补齐了随机歌词样式与候选池、快捷参数、带示例歌词的样式预览、本机字体选择、视频背景和智能动感。视频保持静音并跟随播放进度；透明窗口中暂不显示视频。智能动感需要先选择与当前播放版本相同的完整音频，使用随构建附带的上游模型进行本地 WebGPU 分析；分析结果保存在本机，可在“只用已分析”模式复用。首次构建会下载并校验两份音频模型，共约 133 MB。程序运行时从包内读取。

0.5.9 的完整源码见[发布标签](https://github.com/KONEWS/folia-Lyrics/tree/desktop-v0.5.9)。默认 `main` 分支的源码较旧。构建 0.5.9 时，请先在源码目录切换到该标签。

```bash
git fetch origin --tags
git checkout desktop-v0.5.9
```

准备 Node.js 24+ 和 .NET SDK 10，然后在完整源码目录运行：

```bat
build-windows.cmd
```

脚本会按锁文件安装依赖、检查桌面版本和 TypeScript、运行桌面单测、构建界面并发布 Windows 宿主。完成后，程序位于：

```text
release/0.5.9/win-x64/FoliaLyrics.exe
```

输出目录中的版本来自 `native/FoliaLyrics.csproj`，每个版本独立保存；发布目录包含使用说明、许可证和 `SHA256SUMS.txt`。

只想看看界面，可以运行浏览器预览：

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm exec vite -- --config vite.desktop.config.ts --open /desktop.html
```

本分支已经移除上游的登录、在线音乐播放、云同步、更新、远程控制、扩展系统及 Web/Electron 部署，仅保留桌面程序和歌词匹配所需代码。

浏览器预览可用于调整界面。真实的 Windows 媒体会话、文件对话框和原生亚克力效果需要在 EXE 中体验。

## 开发与验证

桌面端常用检查：

```bash
npm run test:desktop
npm run check:desktop-version
npm run typecheck:desktop
npm run build:desktop
npm run test:desktop:ui
dotnet run --project test/transport-smoke/TransportSmoke.csproj
```

各版本的验证范围和已知限制记录在 [VALIDATION.md](https://github.com/KONEWS/folia-Lyrics/blob/desktop-v0.5.9/VALIDATION.md)。浏览器测试使用模拟宿主消息。另用 WebView2 验证原生文件对话框和资源加载，用 Windows MediaPlayer 验证媒体定位、试听和暂停。不同播放器支持的控制功能可能有所差异。

| 目录 | 内容 |
| --- | --- |
| `src/desktopLyrics` | 桌面歌词界面、控制面板与 WebView 桥接 |
| `native` | Windows 宿主、媒体会话、歌词查找与窗口控制 |
| `src/components/visualizer` | Folia 原版歌词舞台与动态样式 |
| `test` | 前端、传输层和渲染器测试 |
| `public/fonts` | 桌面端使用的离线字体 |

更多桌面功能和版本变化见 [README-DESKTOP.md](https://github.com/KONEWS/folia-Lyrics/blob/desktop-v0.5.9/README-DESKTOP.md) 与 [CHANGELOG-DESKTOP.md](https://github.com/KONEWS/folia-Lyrics/blob/desktop-v0.5.9/CHANGELOG-DESKTOP.md)。

## 关于这个分支

这是从 [chthollyphile/folia-major](https://github.com/chthollyphile/folia-major) 派生的独立项目。感谢上游提供歌词渲染器和视觉效果；这个分支主要加入 Windows 桌面宿主、外部播放器连接、在线歌词匹配，以及围绕桌面使用的界面和操作。

桌面版 **0.5.9** 选择性同步至 [Folia 0.8.6 之后的主线提交](https://github.com/chthollyphile/folia-major/commit/dee99ca420944f16d0f54c6a318ccfe04f7654ce)。桌面版与上游独立编号、独立发布。

项目继续使用 [AGPL-3.0](https://github.com/KONEWS/folia-Lyrics/blob/desktop-v0.5.9/LICENSE) 许可证。第三方许可证见 [licenses/](https://github.com/KONEWS/folia-Lyrics/tree/desktop-v0.5.9/licenses/)，在线资源来源见 [ONLINE-SOURCES.md](https://github.com/KONEWS/folia-Lyrics/blob/desktop-v0.5.9/ONLINE-SOURCES.md)。使用在线歌词、封面和音乐资源时，请遵守对应服务条款与版权要求。
