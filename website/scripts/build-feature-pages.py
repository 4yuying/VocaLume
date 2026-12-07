# -*- coding: utf-8 -*-
"""Generate the localized feature pages (/captions/ and /text/) from the main pages' header."""
import re
from html import escape as e
from pathlib import Path

dist = Path(__file__).resolve().parents[1] / 'dist'
SITE_ORIGIN = 'https://vocalume.vercel.app'
ASSET_VERSION = '20261207'
FILES = {'zh-Hant': 'index.html', 'zh-Hans': 'zh-CN.html', 'en': 'en.html', 'ja': 'ja.html', 'ko': 'ko.html'}

BACK = {'zh-Hant': '回到首頁', 'zh-Hans': '返回首页', 'en': 'Back to home', 'ja': 'ホームに戻る', 'ko': '홈으로'}
DOWNLOAD = {'zh-Hant': '免費下載', 'zh-Hans': '免费下载', 'en': 'Download free', 'ja': '無料でダウンロード', 'ko': '무료 다운로드'}

PAGES = {
    'captions': {
        'zh-Hant': ('翻譯字幕', '把聽到的外語即時翻成字幕，也能把錄好的影片做成字幕檔。', [
            ('聲音從哪裡來', ['電腦聲音：直播、影片、會議，電腦正在播的都能翻。', '麥克風：翻譯現場說的話。', '瀏覽器分頁：用擴充功能直接擷取分頁聲音（Chrome、Edge、Opera GX）。', '直播網址：貼上 YouTube、Twitch、Kick 或 TwitCasting 的直播連結，不用開著網頁播放也有字幕。需要登入才能看的直播不支援。']),
            ('字幕外觀', ['調整字體大小、文字與描邊顏色、背景顏色與透明度。', '字幕框可拖到螢幕任何位置，從邊角調整大小，每個螢幕各自記住。', '可只顯示譯文，或原文加譯文。']),
            ('放進直播', ['把字幕輸出到 OBS，疊在直播畫面上給觀眾看。', '原文和譯文相同時只顯示一行；連線中斷會自動恢復。']),
            ('檔案字幕', ['把錄好的影片或音檔翻成字幕，支援 MP3、M4A、WAV、MP4 等常見格式。', '點一句就跳到那個時間回放，直接修改譯文。', '匯出 SRT 字幕檔或純文字。', '指定資料夾後，放進去的新檔案會自動翻譯。']),
            ('直播用語更準', ['メン限、赤スパ、同接、합방 等直播用語照直播的意思翻。', '在詞彙表加入常被聽錯的名字，辨識時自動更正。']),
        ]),
        'zh-Hans': ('翻译字幕', '把听到的外语实时翻成字幕，也能把录好的视频做成字幕文件。', [
            ('声音从哪里来', ['电脑声音：直播、视频、会议，电脑正在播放的都能翻。', '麦克风：翻译现场说的话。', '浏览器标签页：用扩展程序直接获取标签页声音（Chrome、Edge、Opera GX）。', '直播网址：粘贴 YouTube、Twitch、Kick 或 TwitCasting 的直播链接，不用开着网页播放也有字幕。需要登录才能看的直播不支持。']),
            ('字幕外观', ['调整字体大小、文字与描边颜色、背景颜色与透明度。', '字幕框可拖到屏幕任何位置，从边角调整大小，每个屏幕各自记住。', '可只显示译文，或原文加译文。']),
            ('放进直播', ['把字幕输出到 OBS，叠在直播画面上给观众看。', '原文和译文相同时只显示一行；连接中断会自动恢复。']),
            ('文件字幕', ['把录好的视频或音频翻成字幕，支持 MP3、M4A、WAV、MP4 等常见格式。', '点一句就跳到那个时间回放，直接修改译文。', '导出 SRT 字幕文件或纯文本。', '指定文件夹后，放进去的新文件会自动翻译。']),
            ('直播用语更准', ['メン限、赤スパ、同接、합방 等直播用语按直播的意思翻译。', '在词汇表加入常被听错的名字，识别时自动更正。']),
        ]),
        'en': ('Captions', 'Turn speech in another language into live translated captions, or caption a recorded video.', [
            ('Where the sound comes from', ['Computer audio: streams, videos and meetings, whatever your computer is playing.', 'Microphone: translate what is said in the room.', 'Browser tab: the extension captures a tab directly (Chrome, Edge, Opera GX).', 'Livestream link: paste a YouTube, Twitch, Kick or TwitCasting link and get captions without playing the page. Streams that need a sign-in are not supported.']),
            ('Caption appearance', ['Set the text size, text and outline colors, background color and opacity.', 'Drag the caption box anywhere and resize it from its edges; each display remembers its own.', 'Show the translation only, or the original with it.']),
            ('On your stream', ['Send captions to OBS and lay them over your stream for viewers.', 'Identical original and translation show as one line; a dropped connection recovers by itself.']),
            ('File subtitles', ['Caption a recorded video or audio file: MP3, M4A, WAV, MP4 and other common formats.', 'Click a line to replay from that moment and edit the translation.', 'Export an SRT subtitle file or plain text.', 'Choose a folder and new files dropped in are translated automatically.']),
            ('Livestream words', ['Stream terms such as メン限, 赤スパ, 同接 and 합방 keep their livestream meaning.', 'Add names that get misheard to the glossary, and recognition corrects them.']),
        ]),
        'ja': ('翻訳字幕', '聞こえた外国語をリアルタイムで字幕に翻訳します。録画した動画の字幕ファイルも作れます。', [
            ('音声の取り込み先', ['パソコンの音声：配信、動画、会議など、再生中のものを翻訳。', 'マイク：その場で話した言葉を翻訳。', 'ブラウザーのタブ：拡張機能でタブの音声を直接取り込み（Chrome、Edge、Opera GX）。', '配信 URL：YouTube、Twitch、Kick、TwitCasting の配信リンクを貼るだけで、ページを再生しなくても字幕が出ます。ログインが必要な配信には対応していません。']),
            ('字幕の見た目', ['文字サイズ、文字と縁取りの色、背景色と透明度を調整。', '字幕枠は画面のどこへでもドラッグでき、端からサイズ変更。ディスプレイごとに記憶します。', '訳文のみ、または原文と訳文を表示。']),
            ('配信に載せる', ['字幕を OBS に出力し、配信画面に重ねて視聴者に表示。', '原文と訳文が同じときは 1 行だけ表示。接続が切れても自動で復帰します。']),
            ('ファイル字幕', ['録画した動画や音声を字幕化。MP3、M4A、WAV、MP4 など一般的な形式に対応。', '1 行をクリックするとその時点から再生し、訳文を直接修正できます。', 'SRT 字幕ファイルまたはテキストで書き出し。', 'フォルダーを指定すると、追加した新しいファイルを自動で翻訳します。']),
            ('配信用語に強い', ['メン限、赤スパ、同接、합방 などを配信の意味で翻訳。', '聞き間違えやすい名前を用語集に登録すると、認識時に自動で直します。']),
        ]),
        'ko': ('번역 자막', '들리는 외국어를 실시간 번역 자막으로 보여 주고, 녹화한 영상의 자막 파일도 만듭니다.', [
            ('소리 가져오기', ['컴퓨터 소리: 방송, 영상, 회의 등 재생 중인 모든 소리를 번역합니다.', '마이크: 그 자리에서 하는 말을 번역합니다.', '브라우저 탭: 확장 프로그램이 탭 소리를 직접 가져옵니다(Chrome, Edge, Opera GX).', '방송 링크: YouTube, Twitch, Kick, TwitCasting 방송 링크를 붙여 넣으면 페이지를 재생하지 않아도 자막이 나옵니다. 로그인이 필요한 방송은 지원하지 않습니다.']),
            ('자막 모양', ['글자 크기, 글자와 외곽선 색, 배경색과 투명도를 조절합니다.', '자막 상자를 화면 어디로든 옮기고 가장자리에서 크기를 바꿉니다. 화면마다 따로 기억합니다.', '번역만 보거나 원문과 함께 볼 수 있습니다.']),
            ('방송에 넣기', ['자막을 OBS로 보내 방송 화면 위에 띄웁니다.', '원문과 번역이 같으면 한 줄만 보여 주고, 연결이 끊겨도 자동으로 복구합니다.']),
            ('파일 자막', ['녹화한 영상이나 오디오를 자막으로 만듭니다. MP3, M4A, WAV, MP4 등 일반 형식을 지원합니다.', '한 줄을 누르면 그 시점부터 재생하고 번역을 바로 고칠 수 있습니다.', 'SRT 자막 파일이나 텍스트로 내보냅니다.', '폴더를 지정하면 새로 넣은 파일을 자동으로 번역합니다.']),
            ('방송 용어', ['メン限, 赤スパ, 同接, 합방 같은 방송 용어를 방송 뜻대로 번역합니다.', '자주 잘못 들리는 이름을 용어집에 넣으면 인식할 때 자동으로 고칩니다.']),
        ]),
    },
    'text': {
        'zh-Hant': ('文字翻譯', '翻譯網頁上看到的文字，也幫你把回覆翻成對方的語言。', [
            ('網頁', ['按 Alt+A 翻譯整頁，可選雙語對照或直接取代原文。', '可以讓常去的網站每次自動翻譯，適合外文新聞和小說。']),
            ('選取文字', ['選取一段文字後，按浮動按鈕、右鍵選單或 Alt+S。', '譯文直接取代原文，連結和粗體保留；點一下可換回原文。']),
            ('聊天和回覆', ['翻譯 YouTube、Twitch 等直播聊天室和 X 貼文。', '在回覆框用中文寫，翻成日文草稿，確認後再自己送出。', '草、ｗｗｗ、乙、赤スパ 這類聊天用語照直播的意思翻。']),
            ('影音字幕、漫畫、PDF', ['在 Netflix、Disney+、Prime Video、Crunchyroll、Bilibili、ABEMA 把翻譯字幕疊在原字幕上方。', '按 Alt+M 在電腦上辨識漫畫對話框的日文，譯文直接填進對話框。', '用內建閱讀器開 PDF，保留雙欄排版，掃描檔也能辨識。']),
            ('語音回覆', ['在任何地方按 ⌘⇧Y（Windows 為 Ctrl+Shift+Y），說你的語言，再按一次。', 'VocaLume 辨識、翻譯，再把譯文念出來。', '可從喇叭播放，或送到虛擬麥克風（BlackHole、VB-CABLE），讓 Discord 或遊戲裡的人聽到。']),
            ('詞彙表', ['設定全域或個別網站的詞彙表，指定專有名詞要怎麼翻。']),
        ]),
        'zh-Hans': ('文字翻译', '翻译网页上看到的文字，也帮你把回复翻成对方的语言。', [
            ('网页', ['按 Alt+A 翻译整页，可选双语对照或直接替换原文。', '可以让常去的网站每次自动翻译，适合外文新闻和小说。']),
            ('选取文字', ['选中一段文字后，点浮动按钮、右键菜单或 Alt+S。', '译文直接替换原文，链接和粗体保留；点一下可换回原文。']),
            ('聊天和回复', ['翻译 YouTube、Twitch 等直播聊天室和 X 帖子。', '在回复框用中文写，翻成日文草稿，确认后再自己发送。', '草、ｗｗｗ、乙、赤スパ 这类聊天用语按直播的意思翻译。']),
            ('视频字幕、漫画、PDF', ['在 Netflix、Disney+、Prime Video、Crunchyroll、Bilibili、ABEMA 把翻译字幕叠在原字幕上方。', '按 Alt+M 在电脑上识别漫画对话框里的日文，译文直接填进对话框。', '用内置阅读器打开 PDF，保留双栏排版，扫描件也能识别。']),
            ('语音回复', ['在任何地方按 ⌘⇧Y（Windows 为 Ctrl+Shift+Y），说你的语言，再按一次。', 'VocaLume 识别、翻译，再把译文念出来。', '可从扬声器播放，或发送到虚拟麦克风（BlackHole、VB-CABLE），让 Discord 或游戏里的人听到。']),
            ('词汇表', ['设置全局或单个网站的词汇表，指定专有名词怎么翻。']),
        ]),
        'en': ('Text translation', 'Translate the text you read on the web, and turn your replies into the other person\'s language.', [
            ('Web pages', ['Press Alt+A to translate a whole page, side by side or in place.', 'Let sites you visit often translate automatically: handy for foreign news and novels.']),
            ('Selected text', ['Select text, then use the floating button, the context menu or Alt+S.', 'The translation replaces the text in place with links and emphasis kept; click it to bring the original back.']),
            ('Chat and replies', ['Translate YouTube and Twitch live chat and posts on X.', 'Write in your language in the reply box, get a draft in theirs, check it and send it yourself.', 'Chat slang such as 草, ｗｗｗ, 乙 and 赤スパ is read the way streams use it.']),
            ('Video subtitles, manga, PDF', ['Overlay translated subtitles on Netflix, Disney+, Prime Video, Crunchyroll, Bilibili and ABEMA.', 'Press Alt+M to read Japanese in manga speech bubbles on your device and set the translation inside them.', 'Open PDFs in the built-in reader, with two-column layouts kept and scanned pages recognized.']),
            ('Voice reply', ['Press ⌘⇧Y (Ctrl+Shift+Y on Windows) anywhere, speak in your language and press again.', 'VocaLume recognizes, translates and speaks the translation.', 'Play it through your speakers or a virtual microphone (BlackHole, VB-CABLE) so people in Discord or a game hear it.']),
            ('Glossary', ['Set global or per-site glossaries for how names and terms are translated.']),
        ]),
        'ja': ('テキスト翻訳', 'Web で読む文章を翻訳し、返信も相手の言語に翻訳します。', [
            ('Web ページ', ['Alt+A でページ全体を翻訳。対訳表示か置き換えを選べます。', 'よく見るサイトは毎回自動で翻訳できます。海外ニュースや小説に便利です。']),
            ('選択したテキスト', ['文章を選んで、フローティングボタン、右クリックメニュー、または Alt+S。', '訳文がその場で置き換わり、リンクや強調はそのまま。クリックで原文に戻せます。']),
            ('チャットと返信', ['YouTube や Twitch の配信チャット、X の投稿を翻訳。', '返信欄に自分の言語で書くと相手の言語の下書きになり、確認してから自分で送信します。', '草、ｗｗｗ、乙、赤スパ などのチャット用語も配信の意味で翻訳。']),
            ('動画字幕・漫画・PDF', ['Netflix、Disney+、Prime Video、Crunchyroll、Bilibili、ABEMA で翻訳字幕を原文字幕の上に表示。', 'Alt+M で漫画の吹き出しの日本語を端末上で読み取り、訳文を吹き出しの中に表示。', '内蔵リーダーで PDF を開き、2 段組みを保ったまま翻訳。スキャンした PDF も読み取れます。']),
            ('音声返信', ['どこでも ⌘⇧Y（Windows は Ctrl+Shift+Y）を押して話し、もう一度押します。', 'VocaLume が認識・翻訳して、訳文を読み上げます。', 'スピーカーか仮想マイク（BlackHole、VB-CABLE）に出力して、Discord やゲームの相手に届けられます。']),
            ('用語集', ['全体またはサイトごとの用語集で、固有名詞の訳し方を指定できます。']),
        ]),
        'ko': ('텍스트 번역', '웹에서 읽는 글을 번역하고, 답장도 상대의 언어로 바꿔 줍니다.', [
            ('웹 페이지', ['Alt+A로 페이지 전체를 번역합니다. 원문과 함께 보거나 바꿔서 볼 수 있습니다.', '자주 가는 사이트는 매번 자동으로 번역할 수 있어 외국 뉴스나 소설에 편리합니다.']),
            ('선택한 텍스트', ['글을 선택한 뒤 떠 있는 버튼, 오른쪽 클릭 메뉴 또는 Alt+S를 누릅니다.', '번역이 그 자리에서 원문을 바꾸고 링크와 강조는 유지됩니다. 누르면 원문으로 돌아갑니다.']),
            ('채팅과 답장', ['YouTube, Twitch 방송 채팅과 X 게시물을 번역합니다.', '답장 칸에 내 언어로 쓰면 상대 언어로 초안을 만들고, 확인한 뒤 직접 보냅니다.', '草, ｗｗｗ, 乙, 赤スパ 같은 채팅 용어도 방송 뜻대로 번역합니다.']),
            ('영상 자막·만화·PDF', ['Netflix, Disney+, Prime Video, Crunchyroll, Bilibili, ABEMA에서 번역 자막을 원래 자막 위에 띄웁니다.', 'Alt+M으로 만화 말풍선의 일본어를 기기에서 읽고 번역을 말풍선 안에 넣습니다.', '내장 리더로 PDF를 열어 2단 구성을 유지한 채 번역하고, 스캔한 PDF도 읽습니다.']),
            ('음성 답장', ['어디서든 ⌘⇧Y(Windows는 Ctrl+Shift+Y)를 누르고 말한 뒤 다시 누릅니다.', 'VocaLume이 인식하고 번역한 뒤 소리 내어 읽어 줍니다.', '스피커나 가상 마이크(BlackHole, VB-CABLE)로 내보내 Discord나 게임 상대에게 들려줄 수 있습니다.']),
            ('용어집', ['전체 또는 사이트별 용어집으로 고유 명사의 번역을 정할 수 있습니다.']),
        ]),
    },
}


def url(section: str, lang: str) -> str:
    file = FILES[lang]
    return f'{SITE_ORIGIN}/{section}/' + ('' if file == 'index.html' else file)


for section, languages in PAGES.items():
    out = dist / section
    out.mkdir(exist_ok=True)
    alternates = '\n'.join(f'<link rel="alternate" hreflang="{lang}" href="{url(section, lang)}">' for lang in FILES)
    alternates += f'\n<link rel="alternate" hreflang="x-default" href="{url(section, "en")}">'
    for lang, (title, intro, blocks) in languages.items():
        file = FILES[lang]
        home = '/' if file == 'index.html' else '/' + file
        source = (dist / file).read_text(encoding='utf-8')
        skip = re.search(r'<a class="skip" href="#main">.*?</a>', source)[0]
        header = re.search(r'<header.*?</header>', source, re.S)[0]
        header = header.replace('href="#"', f'href="{home}"').replace('href="#', f'href="{home}#')
        header = header.replace('src="assets/', 'src="../assets/')
        own = f'href="/{section}/' + ('' if file == 'index.html' else file) + '"'
        header = header.replace(own, own + ' aria-current="page"')
        download = '/download/' + ('' if file == 'index.html' else file)
        body = '\n'.join(
            f'<section><h2>{e(h2)}</h2><ul class="feature-points">'
            + ''.join(f'<li>{e(item)}</li>' for item in items) + '</ul></section>'
            for h2, items in blocks
        )
        html = f'''<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#ffffff">
<meta name="description" content="{e(intro)}">
<title>{e(title)} · VocaLume</title>
<link rel="canonical" href="{url(section, lang)}">
{alternates}
<meta property="og:type" content="website">
<meta property="og:site_name" content="VocaLume">
<meta property="og:title" content="{e(title)} · VocaLume">
<meta property="og:description" content="{e(intro)}">
<meta property="og:url" content="{url(section, lang)}">
<meta property="og:image" content="{SITE_ORIGIN}/assets/og-card.jpg">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="../assets/vocalume.png">
<link rel="stylesheet" href="../site.css?v={ASSET_VERSION}">
<link rel="stylesheet" href="../download.css?v={ASSET_VERSION}">
</head>
<body>
{skip}
{header}
<main class="download-main feature-main wrap" id="main">
<p class="eyebrow">VocaLume</p>
<h1>{e(title)}</h1>
<p class="download-intro">{e(intro)}</p>
{body}
<p class="feature-actions"><a class="button primary" href="{download}">{e(DOWNLOAD[lang])} ↓</a><a class="text-link" href="{home}">← {e(BACK[lang])}</a></p>
</main>
<footer class="footer wrap"><a class="brand" href="{home}">VocaLume</a></footer>
<script src="../language.js?v={ASSET_VERSION}"></script>
</body>
</html>
'''
        (out / file).write_text(html, encoding='utf-8')
