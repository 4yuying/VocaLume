<p align="center">
  <img src="./brand/VocaLume-icon-original.png" width="96" height="96" alt="VocaLume のロゴ：青い「中」の吹き出しとミントグリーンの「あ」の吹き出し、横に音声波形">
</p>

<h1 align="center">VocaLume</h1>

<p align="center">
  <strong>どんな配信も理解して、どんな言語でも返信。</strong><br>
  自分のパソコン上で動く、無料のバイリンガル字幕・チャット翻訳・返信下書き翻訳。配信、動画、チャットに対応。
</p>

<p align="center">
  <a href="https://github.com/4yuying/VocaLume/releases/tag/5.0.0"><img src="https://img.shields.io/github/v/release/4yuying/VocaLume?label=release" alt="最新リリース"></a>
  <a href="https://github.com/4yuying/VocaLume/actions/workflows/compatibility.yml"><img src="https://github.com/4yuying/VocaLume/actions/workflows/compatibility.yml/badge.svg" alt="互換性・安定性チェック"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-informational" alt="対応プラットフォーム：Windows と macOS">
  <img src="https://img.shields.io/badge/status-stable-brightgreen" alt="ステータス：安定版">
</p>

<p align="center">
  <a href="#ダウンロード">ダウンロード</a> ·
  <a href="#クイックスタート">クイックスタート</a> ·
  <a href="#機能">機能</a> ·
  <a href="https://vocalume.4yuying.tech/#demo">デモ動画</a> ·
  <a href="./installation.md">インストールガイド（英語）</a> ·
  <a href="./README.md">ドキュメント</a><br>
  <a href="../README.md">English</a> · <a href="./README.zh-TW.md">繁體中文</a> · <a href="./README.zh-CN.md">简体中文</a> · <a href="./README.ko.md">한국어</a>
</p>

[![日本語の YouTube ライブ配信で動く VocaLume：動画に日本語と繁体字中国語の二言語字幕、右側のチャット欄では各メッセージの下に翻訳が表示されている。クリックすると VocaLume のサイトでデモ動画を見られます。](https://vocalume.4yuying.tech/assets/demo-poster.png)](https://vocalume.4yuying.tech/#demo)

<p align="center"><sub>▶ VocaLume のサイトで<a href="https://vocalume.4yuying.tech/#demo">デモ動画を見る</a>。<br>配信クリップ：<a href="https://www.youtube.com/watch?v=KISmMEKMBjk&t=1465s">鹿乃まほろ・元の配信 ↗</a> · #まほろくりっぷ<br>配信映像と字幕は実際の録画で、ブラウザ・チャット・視聴者数は再現です。非公式であり、配信者との提携や推薦はありません。</sub></p>

VocaLume はデスクトップアプリとブラウザ拡張機能で構成されています。アプリはパソコンで再生中の音声を聞き取り、二言語の字幕をリアルタイムに表示します。拡張機能は対応サイトの投稿・タイトル・チャットを翻訳し、あなたが書いた下書きを別の言語に変換します。送信するかどうかは**あなた自身**が決めます。ローカルモードでは音声認識も翻訳もすべて自分のパソコン上で動き、アカウントも有料 API も不要です。メッセージを勝手に送信することはありません。

音声・閲覧・入力の翻訳言語はそれぞれ個別に選べます。

**最近の更新**

- **[5.0.0](./releases/5.0.0.md)** · 音声認識モデルを言語ごとに記憶します。話し始めの字幕をより早く表示し、同じブラウザセッションでページを再読み込みすると翻訳済みの文を再利用できます。
- **[4.9.1](./releases/4.9.1.md)** · 対訳表示で同じ短い段落が複数ある場合、最初の段落が消えても、スクロールして戻ると残りの段落に訳文が表示されます。YouTube のプレーヤーが切り替わると、古いプレーヤーから遅れて届く音声を破棄します。音声の取り込みを止めても、手動で設定した音量を維持します。デスクトップ版の依存パッケージの脆弱性も修正しました。
- **[4.9.0](./releases/4.9.0.md)** · 日本語字幕を間のある箇所でより安定して区切り、音声が途切れると字幕を自動で隠します。原文と訳文のフォント、チャットの訳文の色を選べます。ページ翻訳は表示中の段落と選択したテキストを優先し、対応する Apple シリコン Mac では複数の段落を同時に翻訳できます。
- **[4.8.0](./releases/4.8.0.md)** · 翻訳をオフにして原文だけを表示できます。YouTube では動画の音声だけを字幕にでき、タブ内のほかの音は入りません。ドラッグできるフローティング字幕に対応するサイトも増えました。
- **[4.7.0](./releases/4.7.0.md)～[4.7.2](./releases/4.7.2.md)** · 配信 URL の字幕、音声返信、ページ・漫画・PDF の翻訳、選択式の Hy-MT3 1.8B モデル、原文 SRT の書き出し。

アプリと拡張機能を両方更新してください。詳しくは[変更履歴](../CHANGELOG.md)へ。

## ダウンロード

**最新版：[VocaLume 5.0.0](https://github.com/4yuying/VocaLume/releases/tag/5.0.0)**。お使いのパソコンに合うファイルを選んでください。*Source code* のアーカイブは不要です。

**Apple シリコン搭載 Mac での更新**　上書きする前に旧版の VocaLume.app をコピーしておいてください。同梱の Haas-ja を再利用するには、新版の「モデル」で該当する Q5 または Q8 の「インポート」を選び、コピーしたアプリを指定します。

| お使いのパソコン | インストーラー |
| --- | --- |
| Windows x64 | [VocaLume.Setup.5.0.0.exe](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume.Setup.5.0.0.exe) |
| Mac · Apple シリコン（M1–M5） | [VocaLume-5.0.0-arm64.dmg](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0-arm64.dmg) |
| Mac · Intel | [VocaLume-5.0.0.dmg](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0.dmg) |
| ブラウザ拡張機能 · Windows（Chrome／Edge） | [vocalume-extension-windows.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension-windows.zip) |
| ブラウザ拡張機能 · 共通版（Chrome／Edge／Opera GX、Windows 接続ツール同梱） | [vocalume-extension.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension.zip) |
| ブラウザ拡張機能 · Firefox 140 以降（ページとチャットの翻訳。タブ音声の字幕は非対応。[一時的な読み込み](./firefox-extension-install.md)） | [vocalume-extension-firefox.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension-firefox.zip) |
| Linux x64 · 実験的 | [VocaLume-5.0.0.AppImage](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0.AppImage) |

Mac の種類は「この Mac について」で確認できます。Mac 版はアドホック署名で、Apple の公証は受けていません。Windows のインストーラーは未署名です。リリースページの `SHA256SUMS.txt` でダウンロードしたファイルを確認してください（[手順・英語](./installation.md#verify-downloads)）。

## クイックスタート

1. **デスクトップアプリをインストール**し、音声の言語を選びます。「モデル」で必要な音声認識モデルをダウンロードして「使用」を選びます。翻訳字幕を使う場合は翻訳モデルも選びます。
2. **Web サイトで使うには拡張機能も追加します。** ZIP を残しておくフォルダに展開し、`chrome://extensions`（Chrome）、`edge://extensions`（Edge）、または `opera://extensions`（Opera GX）を開いて**デベロッパーモード**をオンにし、**パッケージ化されていない拡張機能を読み込む**を選びます。
3. **拡張機能とアプリを一度だけ接続**すると、ブラウザ字幕でローカルエンジンが使えます：[Mac](./installation.md#connect-the-mac-app) · [Windows](./installation.md#connect-the-windows-app)（英語）。
4. **動画を再生して字幕を開始**するか、対応サイトでテキスト翻訳をオンにします。翻訳された返信を確認してから、自分で送信します。

[インストール手順（英語）](./installation.md) · [トラブルシューティング（英語）](./installation.md#troubleshooting) · [拡張機能と API の設定（英語）](./extension-guide.md)

## 機能

| | できること |
| --- | --- |
| **聞く** | パソコンで流れるあらゆる音声をリアルタイムで二言語字幕に。字幕グループは 1 つまたは 4 つから選べます。YouTube の **CC モード**では動画自体の字幕を翻訳します。アプリに YouTube、Twitch、Kick、TwitCasting の配信 URL を貼り付けることも、YouTube の動画の音声だけを字幕にすることもできます。 |
| **読む** | YouTube、X、Discord、Twitch などの対応サイトで、投稿・タイトル・チャットの下に翻訳を表示します。 |
| **返信する** | 慣れた言語で入力し、翻訳ボタン（または Tab）を押すと、サイトの入力欄の中で相手の言語に変換されます。自動送信はしません。 |
| **話す** | 音声返信で録音を開始し、話し終えて録音を停止すると、翻訳を読み上げます。仮想マイクに出力すれば Zoom、Meet、Discord の相手にも届きます。 |
| **もっと読む** | ページ全体（Alt+A）や選択範囲（Alt+S）、Netflix・Prime Video・Crunchyroll などの字幕、漫画の吹き出し（Alt+M）、PDF を翻訳。サイトごとの用語集も使えます。 |
| **ファイルを字幕に** | 音声・動画ファイルから字幕を作り、原文、訳文、または両方を SRT で書き出せます。 |
| **スマホで見る** | Tailscale Serve の非公開リンクとペアリングコードで、スマホからリアルタイム字幕とテキスト翻訳を使えます。 |
| **配信する** | OBS のブラウザソースまたはテキストファイルで字幕を表示。Windows では OBS のテキストソースへ直接送ることもできます。訳文のみ、または原文と訳文の両方を表示できます。 |
| **調整する** | チャンネルごとに配信者名・ゲーム用語・配信用語を設定。字幕のフォント、色、縁取り、背景もカスタマイズできます。 |
| **エンジンを選ぶ** | ローカルモデル（PLaMo 3 Translate、Hy-MT3 1.8B、SenseVoice、Haas-ja、Qwen3-ASR）、または任意で自分の Gemini、OpenAI、Claude、互換 API キーを使えます。 |

<table>
  <tr>
    <td width="50%"><a href="https://vocalume.4yuying.tech/#demo"><img src="https://vocalume.4yuying.tech/assets/chat-poster.jpg" alt="Discord チャットの再現画面：日本語メッセージの下に中国語訳が表示され、「中 → 日」ボタンで下書きを日本語に変換"></a></td>
    <td width="50%"><a href="https://vocalume.4yuying.tech/#demo"><img src="https://vocalume.4yuying.tech/assets/obs-poster.jpg" alt="OBS 配信の再現画面：配信者の日本語音声が日本語と繁体字中国語の字幕になり、視聴者の英語・中国語・韓国語のコメントが日本語に翻訳されて配信者に表示される"></a></td>
  </tr>
  <tr>
    <td align="center"><sub><strong>別の言語で返信</strong> · チャットデモ</sub></td>
    <td align="center"><sub><strong>配信者向けの双方向翻訳</strong> · OBS デモ</sub></td>
  </tr>
</table>

## 対応環境と要件

| | 状況 |
| --- | --- |
| **Windows x64** | デスクトップアプリと拡張機能。ローカル接続は Chrome と Edge で確認済み（[検収レポート](./reports/windows-acceptance-2026-11-06.md)）。 |
| **macOS** | Apple シリコン版と Intel 版。Chrome と Opera GX で接続を確認済みです。Apple シリコン搭載 Mac と Windows x64 では Haas-ja と Qwen3-ASR を追加でダウンロードできます。 |
| **Linux x64** | 実験的。単体アプリまたはブラウザのみのモードで利用できます。 |
| **iPhone** | テスト中。ソースからビルドします。ネイティブアプリ（[`iphone-app/`](../iphone-app/)）と YouTube 字幕 Web アプリ（[`youtube-pwa/`](../youtube-pwa/)）。 |
| **ブラウザのみの字幕** | WebGPU とネットワーク翻訳が必要です。 |
| **表示言語** | English、繁體中文、简体中文、日本語、한국어。アプリと拡張機能を接続すると表示言語が同期され、公式サイトでも拡張機能が有効なら同期されます。翻訳する言語は別に設定します。 |

速度はパソコンの性能とその時の負荷によって変わります。モデルは初回使用時にダウンロードされ、それぞれ独自のライセンスがあります。

## プライバシー

ローカルモードでは、音声・字幕・下書きはすべて自分のパソコン上で処理されます。ブラウザのみの翻訳や、有効にしたクラウドエンジンを使う場合は、翻訳する音声やテキストがその提供元に送信され、提供元のプライバシー規約と料金が適用されます。VocaLume があなたの代わりに投稿・送信することはありません。問題を報告する際は、パスワードや API キーを含めないでください。詳細は[プライバシー（英語）](./legal/privacy.md)をご覧ください。

## 保証できること・できないこと

- **認識や翻訳は間違えることがあります。** 大事な内容は原文と照らし合わせてください。人名、代名詞、スラングは特に注意が必要です。
- **音声返信**は macOS 26 では対応するすべての言語を認識します。Windows と古い Mac では字幕用の認識エンジンを使うため、字幕の言語しか認識できない場合があります。Windows の音声出力は実機で未確認です。
- **自動チェックは人によるレビューではありません。** 品質結果は特定の言語ペアと端末を対象としたもので、すべての環境を保証するものではありません。[品質結果と制限事項](./quality/README.md)をご覧ください。
- **インストーラーは未署名です。** コード署名が完了するまでは、初回インストール時にシステム警告が表示されます。

## 最新情報を受け取る

- **リリース通知：** [GitHub プロジェクト](https://github.com/4yuying/VocaLume)で **Watch → Custom → Releases → Apply** を選ぶと、新しいバージョンの通知が届きます。⭐ Star はブックマークで、通知は届きません。
- **変更履歴：** [CHANGELOG.md](../CHANGELOG.md) と[リリースノート](./releases/README.md)（旧バージョンへの戻し方を含む）。
- **アップデート：** 音声キャプチャを停止してから、新しいバージョンを上書きインストールします（[詳細・英語](./installation.md#updating)）。

## フィードバックと参加

[不具合の報告や機能の提案はこちら](https://github.com/4yuying/VocaLume/issues/new/choose)。OS、VocaLume のバージョン、選んだ言語、何が起きたかを添えてください。

### `main` に取り込んだ貢献

- [**humanNoC3**](https://github.com/humanNoC3)は [#74](https://github.com/4yuying/VocaLume/pull/74) で、プレーヤーの切り替えや広告などのテスト方法とテストケースを提案しました。[#78](https://github.com/4yuying/VocaLume/pull/78) では、この提案のうち[調整したテスト](https://github.com/4yuying/VocaLume/commit/1a97bdfaf33b80790a18d0e0a5487ee6c33452b9)だけを取り込みました。
- [**skytale-bot**](https://github.com/skytale-bot)は自動メンテナンスの一環として [#77](https://github.com/4yuying/VocaLume/pull/77) を提出し、[コミット `088db0e`](https://github.com/4yuying/VocaLume/commit/088db0e184c5eda3c0c8e5dae77ee5e564c6553d) でデスクトップアプリのロックファイルにある `ws` を 8.23.1 から 8.23.4 に更新しました。

[貢献者とその取り組み](../CONTRIBUTORS.md)には、不具合報告や質問、元になったプロジェクトも掲載しています。

<details>
<summary><strong>開発者向け：</strong>リポジトリ構成、ビルド、テスト</summary>

| フォルダ | 内容 |
| --- | --- |
| [`extension/`](../extension/) | ブラウザ拡張機能と native messaging 接続 |
| [`desktop-app/`](../desktop-app/) | Electron デスクトップアプリとローカルの音声／翻訳エンジン |
| [`website/`](../website/) | 多言語の製品サイトとインストールページ |
| [`docs/`](./) | ガイド、リリースノート、品質レポート、法的表記 |
| [`scripts/`](../scripts/) | パッケージングとメンテナンス |

まずは[開発ガイド（英語）](./development.md)から。Windows：[セットアップとトラブルシューティング](./windows-repair.md) · [性能レポート](./reports/windows-validation-2026-11-06.md)。リリースビルドは [`release`](../.github/workflows/release.yml) と [`beta`](../.github/workflows/beta.yml) ワークフローで作成され、[`compatibility`](../.github/workflows/compatibility.yml) が安定性チェックを実行します。

</details>

## ライセンスとクレジット

VocaLume のオリジナル部分は [VocaLume Noncommercial License 1.0](../LICENSE) のもとで**非商用**に限り無料で利用できます。商用利用や再販には事前の書面による許可が必要で、派生版は README と「情報」画面に VocaLume のクレジットを記載する必要があります。デスクトップ部分の一部は [LiveTranslate](https://github.com/rioX432/live-translate) に由来し、その MIT ライセンスを保持しています。モデルやその他のサードパーティのコードはそれぞれのライセンスに従います（[サードパーティ表記](./legal/third-party-notices.md)）。ライセンスの正式な条文は英語版です。
