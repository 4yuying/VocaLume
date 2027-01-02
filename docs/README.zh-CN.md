<p align="center">
  <img src="./brand/VocaLume-icon-original.png" width="96" height="96" alt="VocaLume 标志：蓝色「中」对话框与薄荷绿「あ」对话框，旁边有声波">
</p>

<h1 align="center">VocaLume</h1>

<p align="center">
  <strong>看懂每一场直播，用任何语言回复。</strong><br>
  免费、在自己电脑上运行的双语字幕、聊天室翻译与回复草稿翻译，适用直播、视频与聊天。
</p>

<p align="center">
  <a href="https://github.com/4yuying/VocaLume/releases/tag/5.0.0"><img src="https://img.shields.io/github/v/release/4yuying/VocaLume?label=release" alt="最新版本"></a>
  <a href="https://github.com/4yuying/VocaLume/actions/workflows/compatibility.yml"><img src="https://github.com/4yuying/VocaLume/actions/workflows/compatibility.yml/badge.svg" alt="兼容性与稳定性检查"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-informational" alt="平台：Windows 与 macOS">
  <img src="https://img.shields.io/badge/status-stable-brightgreen" alt="状态：正式版">
</p>

<p align="center">
  <a href="#下载">下载</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#功能">功能</a> ·
  <a href="https://vocalume.4yuying.tech/#demo">视频示范</a> ·
  <a href="./user-guide.md">使用手册（繁体）</a> ·
  <a href="./README.md">文档</a><br>
  <a href="../README.md">English</a> · <a href="./README.zh-TW.md">繁體中文</a> · <a href="./README.ja.md">日本語</a> · <a href="./README.ko.md">한국어</a>
</p>

[![VocaLume 在日文 YouTube 直播上的画面：视频上显示日文与中文双语字幕，右侧聊天室每条留言下方都有中文翻译。点击前往 VocaLume 网站观看示范视频。](https://vocalume.4yuying.tech/assets/demo-poster.png)](https://vocalume.4yuying.tech/#demo)

<p align="center"><sub>▶ 到 VocaLume 网站<a href="https://vocalume.4yuying.tech/#demo">观看示范视频</a>。<br>直播片段：<a href="https://www.youtube.com/watch?v=KISmMEKMBjk&t=1465s">鹿乃まほろ・原直播 ↗</a> · #まほろくりっぷ<br>实录字幕，界面、聊天室与观看人数为模拟。非官方，无合作或推荐关系。</sub></p>

VocaLume 由桌面 App 与浏览器扩展组成。App 会听电脑播放的声音，实时显示双语字幕；扩展可以翻译支持网站上的帖子、标题和聊天室，也能把你写好的草稿翻成另一种语言，再由**你自己**决定是否发送。本机模式的语音识别与翻译都在你的电脑上运行，不需要账号，也不需要付费 API，而且绝不会替你自动发送消息。

语音、阅读和打字可以分别选择翻译语言，不只限于日文。

**近期更新**

- **[5.0.0](./releases/5.0.0.md)** · 可按语言记住常用的语音识别模型。实时字幕更早显示开头的字句，在同一次浏览中刷新网页，可复用已完成的译文。
- **[4.9.1](./releases/4.9.1.md)** · 双语浏览时，如果网页移除了重复短段落的第一段，快速滚回来仍能补上其余几段的译文。YouTube 更换播放器时会丢弃旧音频，停止采集后保留你手动调整的音量。另修复了桌面版依赖项的安全问题。
- **[4.9.0](./releases/4.9.0.md)** · 日语字幕在停顿处的断句更稳定，没有新语音时字幕会自动隐藏。原文和译文可分别选择字体，聊天译文可自定义颜色。翻译网页时优先处理当前可见的段落和选中的文字，支持的 Apple Silicon Mac 可同时翻译多个段落。
- **[4.8.0](./releases/4.8.0.md)** · 可以关闭翻译、只看原文。YouTube 可只收取视频声音，不收进标签页内的其他音效。更多网站支持可拖动的浮动字幕。
- **[4.7.0](./releases/4.7.0.md)～[4.7.2](./releases/4.7.2.md)** · 直播链接字幕、语音回复、整页／漫画／PDF 翻译、可选用的 Hy-MT3 1.8B 模型，以及导出原文 SRT。

请同时更新桌面端和浏览器扩展。完整列表见[更新记录](../CHANGELOG.md)。

## 下载

**最新版：[VocaLume 5.0.0](https://github.com/4yuying/VocaLume/releases/tag/5.0.0)**。直接点击适合你电脑的文件即可；**Source code 是源代码，不是安装程序。**

**Apple Silicon 升级提醒**　替换前请先保留一份旧版 VocaLume.app。要复用内置的 Haas-ja，请在新版“模型”中找到对应的 Q5 或 Q8，点击“导入”并选择保留的 App。

| 你的电脑 | 安装包 |
| --- | --- |
| Windows x64 | [VocaLume.Setup.5.0.0.exe](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume.Setup.5.0.0.exe) |
| Mac · Apple Silicon（M1–M5） | [VocaLume-5.0.0-arm64.dmg](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0-arm64.dmg) |
| Mac · Intel | [VocaLume-5.0.0.dmg](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0.dmg) |
| 浏览器扩展 · Windows（Chrome／Edge） | [vocalume-extension-windows.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension-windows.zip) |
| 浏览器扩展 · 通用版（Chrome／Edge／Opera GX，含 Windows 连接工具） | [vocalume-extension.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension.zip) |
| 浏览器扩展 · Firefox 140+（网页与聊天翻译，不支持标签页语音字幕；[临时安装](./firefox-extension-install.md)） | [vocalume-extension-firefox.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension-firefox.zip) |
| Linux x64 · 实验性 | [VocaLume-5.0.0.AppImage](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0.AppImage) |

不确定 Mac 的型号？请查看“关于本机”。Mac 版使用临时签名，未经 Apple 公证。Windows 安装程序未签名。可用发布页上的 `SHA256SUMS.txt` 核对下载文件（[方法](./user-guide.md#核對下載)）。

## 快速开始

1. **安装桌面 App**，选择听到的语言。在“模型”中下载所需的语音识别模型，点击“使用”。如需显示译文，再选择翻译模型。
2. **要在网站上使用，再加装扩展。** 把 ZIP 解压到固定文件夹（**之后不能删除**），打开 `chrome://extensions`（Chrome）、`edge://extensions`（Edge）或 `opera://extensions`（Opera GX），开启「开发者模式」，选择「加载已解压的扩展程序」。
3. **让扩展和 App 连接一次**，浏览器字幕才能使用本机引擎：[Mac](./user-guide.md#連接-mac-app-與-extension) · [Windows](./user-guide.md#連接-windows-app-與-extension)。
4. **播放视频并开始字幕**，或在支持的网站开启文字翻译。回复时先看过译文，再自己发送。

[完整安装与使用手册（繁体）](./user-guide.md) · [常见问题](./user-guide.md#常見問題) · [扩展与 API 设置](./extension-guide.md)

## 功能

| | 可以做什么 |
| --- | --- |
| **听懂** | 把电脑上任何声音实时转成双语字幕，可选单组或四组字幕。YouTube 的 **CC 模式**可直接翻译视频自带的字幕。桌面端可直接粘贴 YouTube、Twitch、Kick 或 TwitCasting 直播链接，YouTube 也能只收取视频声音。 |
| **读懂** | 在 YouTube、X、Discord、Twitch 等支持的网站，于帖子、标题和聊天消息下方显示译文。 |
| **回复** | 用熟悉的语言打字，按翻译按钮（或 Tab）就在原本的输入框里换成对方的语言。不会自动发送。 |
| **说出来** | 在“语音回复”开始录音，说完后停止录音。VocaLume 翻译后用扬声器读出来，或送到虚拟麦克风让 Zoom、Meet、Discord 的对方听到。 |
| **读更多** | 整页翻译（Alt+A）、选中翻译（Alt+S）、Netflix、Prime Video、Crunchyroll 等播放器的字幕、漫画对话框（Alt+M）与 PDF，可按网站设置词汇表。 |
| **文件字幕** | 把音视频文件转成字幕，可导出原文、译文或双语 SRT。 |
| **用手机看** | 通过 Tailscale Serve 私人链接与配对码，在手机上看实时字幕、翻译文字。 |
| **直播** | 通过 OBS 浏览器源或文本文件显示字幕；Windows 也能直接推送到 OBS 文本源。可只显示译文，或同时显示原文。 |
| **调整** | 按频道设置主播名称、游戏用语与直播词汇；自定义字幕字体、颜色、描边与背景。 |
| **选择引擎** | 本机模型（PLaMo 3 Translate、Hy-MT3 1.8B、SenseVoice、Haas-ja、Qwen3-ASR），或选填自己的 Gemini、OpenAI、Claude 及兼容 API 密钥。 |

<table>
  <tr>
    <td width="50%"><a href="https://vocalume.4yuying.tech/#demo"><img src="https://vocalume.4yuying.tech/assets/chat-poster.jpg" alt="模拟的 Discord 聊天：日文消息下方显示中文翻译，「中 → 日」按钮把用户的草稿翻成日文"></a></td>
    <td width="50%"><a href="https://vocalume.4yuying.tech/#demo"><img src="https://vocalume.4yuying.tech/assets/obs-poster.jpg" alt="模拟的 OBS 直播：主播的日语语音显示为日文与中文字幕，观众的英文、中文、韩文留言翻成日文给主播看"></a></td>
  </tr>
  <tr>
    <td align="center"><sub><strong>用另一种语言回复</strong> · 聊天示范</sub></td>
    <td align="center"><sub><strong>主播双向翻译</strong> · OBS 示范</sub></td>
  </tr>
</table>

## 支持平台与需求

| | 状态 |
| --- | --- |
| **Windows x64** | 桌面 App 与扩展。本机连接已在 Chrome 与 Edge 测试（[验收报告](./reports/windows-acceptance-2026-11-06.md)）。 |
| **macOS** | 提供 Apple Silicon 和 Intel 版本。浏览器连接已在 Chrome 和 Opera GX 上测试。Apple Silicon 和 Windows x64 可另行下载 Haas-ja 和 Qwen3-ASR。 |
| **Linux x64** | 实验性；可使用独立 App 或纯浏览器模式。 |
| **iPhone** | 测试中，需从源代码构建。原生 App（[`iphone-app/`](../iphone-app/)）与 YouTube 字幕网页版（[`youtube-pwa/`](../youtube-pwa/)）。 |
| **纯浏览器字幕** | 需要 WebGPU 与网络文字翻译。 |
| **界面语言** | English、繁體中文、简体中文、日本語、한국어。App 与扩展连接后会同步界面语言；扩展在官网启用时，官网也会跟着同步。翻译语言另外设置。 |

速度取决于电脑性能与当时负载。模型会在第一次使用时下载，并各有授权条款。

## 隐私

本机模式下，声音、字幕和草稿都在你的电脑上处理。纯浏览器翻译，以及你启用的任何云端引擎，会把要翻译的声音或文字发送到该服务商，并适用他们的隐私条款与收费。VocaLume 不会替你发帖或发送消息。反馈问题时，请不要附上密码或 API 密钥。详见[隐私说明](./legal/privacy.md)。

## 能保证与不能保证的事

- **识别与翻译可能出错。** 重要内容请对照原文；人名、代词与俚语最需要留意。
- **语音回复**在 macOS 26 可识别各种支持的语言；Windows 与较旧的 Mac 使用字幕识别引擎，可能只听得懂字幕语言。Windows 语音尚未在真机测试。
- **自动检查不等于人工审阅。** 质量结果只涵盖特定语言组合与设备，不代表所有环境。详见[测试结果与待验证项目](./quality/README.md)。
- **安装包未签名。** 在完成开发者签名前，第一次安装会出现系统警告。

## 关注新版本

- **新版通知：** 在 [GitHub 项目页](https://github.com/4yuying/VocaLume)选择 **Watch → Custom → 勾选 Releases → Apply**。点 ⭐ Star 只是收藏，不会通知你，也不会自动更新 App。
- **更新记录：** [CHANGELOG.md](../CHANGELOG.md) 与[版本说明](./releases/README.md)，包含如何回到旧版。
- **更新方式：** 先停止收音，再直接安装新版本（[详细步骤](./user-guide.md#更新與回復舊版)）。

## 反馈与参与

[反馈问题或提出功能建议](https://github.com/4yuying/VocaLume/issues/new/choose)。请附上操作系统、VocaLume 版本、选择的语言，以及发生了什么。

### 已合并到 `main` 的贡献

- [**humanNoC3**](https://github.com/humanNoC3) 在 [#74](https://github.com/4yuying/VocaLume/pull/74) 中提供了测试方法和用例，涵盖播放器切换、广告等场景。我们只采用了其中的测试，[改写后](https://github.com/4yuying/VocaLume/commit/1a97bdfaf33b80790a18d0e0a5487ee6c33452b9)通过 [#78](https://github.com/4yuying/VocaLume/pull/78) 合并。
- [**skytale-bot**](https://github.com/skytale-bot) 在 [#77](https://github.com/4yuying/VocaLume/pull/77) 中提交了自动化维护更新。[原始提交 `088db0e`](https://github.com/4yuying/VocaLume/commit/088db0e184c5eda3c0c8e5dae77ee5e564c6553d) 将桌面版锁文件中的 `ws` 从 8.23.1 更新到 8.23.4。

[贡献者与参与内容](../CONTRIBUTORS.md#繁體中文)还列出了问题反馈、提问和上游项目。

<details>
<summary><strong>给开发者：</strong>项目结构、构建与测试</summary>

| 文件夹 | 内容 |
| --- | --- |
| [`extension/`](../extension/) | 浏览器扩展与 native messaging 连接 |
| [`desktop-app/`](../desktop-app/) | Electron 桌面 App 与本机语音／翻译引擎 |
| [`website/`](../website/) | 多语言产品网站与安装页面 |
| [`docs/`](./) | 使用说明、版本说明、质量报告与法律声明 |
| [`scripts/`](../scripts/) | 打包与维护脚本 |

从[开发说明](./development.md)开始。Windows：[安装与疑难排解](./windows-repair.md) · [性能报告](./reports/windows-validation-2026-11-06.md)。正式版由 [`release`](../.github/workflows/release.yml) 与 [`beta`](../.github/workflows/beta.yml) workflow 构建；[`compatibility`](../.github/workflows/compatibility.yml) 负责稳定性检查。

</details>

## 授权与致谢

VocaLume 原创部分依 [VocaLume Noncommercial License 1.0](../LICENSE) 免费供**非商业**使用；商用与转售需事先取得书面同意，衍生版本须在 README 与关于界面注明 VocaLume。第三方原授权保留，旧版已授予的权利不受影响。桌面部分衍生自 [LiveTranslate](https://github.com/rioX432/live-translate)，保留其 MIT 授权；模型与其他第三方代码保留各自授权（[第三方来源与授权](./legal/third-party-notices.md)）。
