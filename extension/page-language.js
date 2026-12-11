(() => {
  const key = 'vocalume.uiLanguage';
  const regionKey = 'vocalume.uiRegionLocale';
  const locales = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko'];
  const messages = {
    '翻譯中…': ['翻译中…', 'Translating…', '翻訳中…', '번역 중…'],
    '翻譯暫時失敗。': ['暂时无法翻译。', 'Translation unavailable.', '翻訳できませんでした。', '번역할 수 없습니다.'],
    '再試一次': ['再试一次', 'Retry', '再試行', '다시 시도'],
    '重新翻譯這則內容': ['重新翻译此内容', 'Retry this translation', 'この翻訳を再試行', '이 번역 다시 시도'],
    '保留原文，重新取得翻譯': ['保留原文，重新翻译', 'Keep the original and retry', '原文を残して再試行', '원문을 유지하고 다시 시도'],
    '已翻譯': ['已翻译', 'Translated', '翻訳済み', '번역 완료'],
    '翻譯留言草稿': ['翻译留言草稿', 'Translate reply draft', '返信の下書きを翻訳', '답장 초안 번역'],
    '翻譯草稿': ['翻译草稿', 'Translation draft', '翻訳の下書き', '번역 초안'],
    '放入留言框': ['放入留言框', 'Insert reply', '返信欄に挿入', '답장 입력란에 넣기'],
    '請先輸入留言。': ['请先输入留言。', 'Enter a reply first.', '返信を入力してください。', '먼저 답장을 입력하세요.'],
    '請先完成輸入法選字。': ['请先完成输入法选字。', 'Finish composing the text first.', '文字の入力を確定してください。', '먼저 글자 입력을 완료하세요.'],
    '原文已修改，請重新翻譯': ['原文已修改，请重新翻译', 'The draft changed. Translate it again.', '原文が変更されました。翻訳し直してください。', '원문이 변경되었습니다. 다시 번역하세요.'],
    '已放入譯文，確認後自行送出': ['已插入译文，请确认后发送', 'Translation inserted. Review it before sending.', '翻訳を挿入しました。確認してから送信してください。', '번역을 넣었습니다. 확인한 뒤 보내세요.'],
    '留言框未接受譯文；請複製下方草稿後貼入。': ['留言框未接受译文，请复制下方草稿后粘贴。', 'Copy the draft below and paste it into the reply field.', '下の下書きをコピーして返信欄に貼り付けてください。', '아래 초안을 복사해 답장 입력란에 붙여 넣으세요.'],
    '請複製上方草稿後貼入留言框。': ['请复制上方草稿后粘贴到留言框。', 'Copy the draft above and paste it into the reply field.', '上の下書きをコピーして返信欄に貼り付けてください。', '위 초안을 복사해 답장 입력란에 붙여 넣으세요.'],
    '網站未接受這次修改。請複製上方譯文，手動貼上再送出。': ['网站未接受这次修改。请复制上方译文，手动粘贴后再发送。', 'The site did not accept the edit. Copy the translation above and paste it before sending.', 'サイトに変更が反映されませんでした。上の翻訳をコピーし、貼り付けてから送信してください。', '사이트에 수정이 반영되지 않았습니다. 위 번역을 복사해 붙여 넣은 뒤 전송하세요.'],
    '可以修改草稿，再放入留言框。': ['可以修改草稿，再放入留言框。', 'Edit the draft before inserting it.', '下書きを編集してから返信欄に挿入できます。', '초안을 수정한 뒤 답장 입력란에 넣을 수 있습니다.'],
    '翻譯失敗，請再試一次。': ['翻译失败，请重试。', 'Translation failed. Try again.', '翻訳に失敗しました。再試行してください。', '번역에 실패했습니다. 다시 시도하세요.'],
    '仍在翻譯，請稍候…': ['仍在翻译，请稍候…', 'Still translating…', 'まだ翻訳しています…', '아직 번역 중입니다…'],
    '翻譯逾時，請再試一次。': ['翻译超时，请重试。', 'Translation timed out. Try again.', '翻訳がタイムアウトしました。再試行してください。', '번역 시간이 초과되었습니다. 다시 시도하세요.'],
    '擴充功能已重新載入。請先保留未送出的留言，再重新整理此頁恢復翻譯。': ['扩展程序已重新加载。请先保存未发送的留言，再刷新此页。', 'The extension reloaded. Save your draft, then refresh this page.', '拡張機能が再読み込みされました。下書きを保存し、ページを更新してください。', '확장 프로그램이 다시 로드되었습니다. 초안을 보관한 뒤 페이지를 새로고침하세요.'],
    'Tab：翻譯並放入留言框；確認後自行送出': ['Tab：翻译并填入留言框，确认后发送', 'Tab: translate and insert the reply', 'Tab：翻訳して返信欄に挿入', 'Tab: 번역 후 답장 입력란에 넣기'],
    'Tab 或點一下翻譯；長按可拖曳位置，確認後自行送出': ['按 Tab 或点击翻译，长按可拖动', 'Press Tab or click to translate. Hold to drag.', 'Tab キーまたはクリックで翻訳。長押しで移動。', 'Tab을 누르거나 클릭해 번역하세요. 길게 눌러 이동할 수 있습니다.'],
    '暫定字幕，句尾會校正': ['暂定字幕，句尾会校正', 'Draft caption', '仮字幕', '임시 자막'],
    '已確認字幕': ['已确认字幕', 'Final caption', '確定字幕', '확정 자막'],
    '翻譯未完成 · 可在「字幕記錄」重試': ['翻译未完成，可在字幕记录中重试', 'Translation incomplete. Retry from Caption history.', '翻訳未完了。字幕履歴から再試行できます。', '번역 미완료. 자막 기록에서 다시 시도할 수 있습니다.'],
    '翻譯未完成': ['翻译未完成', 'Translation incomplete', '翻訳未完了', '번역 미완료'],
    '正在聆聽／翻譯…': ['正在聆听或翻译…', 'Listening or translating…', '聞き取り・翻訳中…', '듣는 중 또는 번역 중…'],
    '翻譯貼文': ['翻译帖子', 'Translate post', '投稿を翻訳', '게시물 번역'],
    '翻譯留言': ['翻译留言', 'Translate comment', 'コメントを翻訳', '댓글 번역'],
    '貼文已更新，請再按一次翻譯。': ['帖子已更新，请重新翻译。', 'The post changed. Translate it again.', '投稿が更新されました。翻訳し直してください。', '게시물이 변경되었습니다. 다시 번역하세요.'],
    '直播語音字幕': ['直播语音字幕', 'Live speech captions', 'ライブ音声字幕', '실시간 음성 자막'],
    '開始語音字幕': ['开始语音字幕', 'Start speech captions', '音声字幕を開始', '음성 자막 시작'],
    '停止語音字幕': ['停止语音字幕', 'Stop speech captions', '音声字幕を停止', '음성 자막 중지'],
    '字幕已停止。': ['字幕已停止。', 'Captions stopped.', '字幕を停止しました。', '자막을 중지했습니다.'],
    '等待此分頁的聲音。': ['正在等待此标签页的声音。', 'Waiting for tab audio.', 'タブの音声を待っています。', '탭 소리를 기다리는 중입니다.'],
    '正在接收分頁聲音': ['正在接收标签页声音', 'Listening to tab audio', 'タブの音声を聞き取り中', '탭 소리를 듣는 중'],
    '字幕已停止，可重新開始。': ['字幕已停止，可以重新开始。', 'Captions stopped. You can start again.', '字幕を停止しました。再開できます。', '자막이 중지되었습니다. 다시 시작할 수 있습니다.'],
    '直播字幕暫時無法使用。': ['暂时无法使用直播字幕。', 'Live captions are temporarily unavailable.', 'ライブ字幕は一時的に利用できません。', '실시간 자막을 일시적으로 사용할 수 없습니다.'],
    'VocaLume 字幕設定': ['VocaLume 字幕设置', 'VocaLume caption settings', 'VocaLume 字幕設定', 'VocaLume 자막 설정'],
    '關閉': ['关闭', 'Close', '閉じる', '닫기'],
    '顯示字幕': ['显示字幕', 'Show captions', '字幕を表示', '자막 표시'],
    '靜音時暫停翻譯': ['静音时暂停翻译', 'Pause when muted', 'ミュート中は翻訳を停止', '음소거 시 번역 일시 중지'],
    '開啟時，YouTube 靜音或音量為 0 時不翻譯。': ['开启时，YouTube 静音或音量为 0 时不翻译。', 'When on, nothing is translated while YouTube is muted or at volume 0.', 'オンにすると、YouTube がミュートまたは音量 0 のときは翻訳しません。', '켜면 YouTube가 음소거되었거나 볼륨이 0일 때 번역하지 않습니다.'],
    '這部影片受版權保護，VocaLume 不會翻譯它的聲音。': ['这部视频受版权保护，VocaLume 不会翻译它的声音。', 'This video is copy-protected, so VocaLume does not translate its sound.', 'この動画は著作権で保護されているため、VocaLume は音声を翻訳しません。', '이 동영상은 저작권 보호를 받으므로 VocaLume이 소리를 번역하지 않습니다.'],
    '無法只聽這部影片，暫時改聽整部電腦的聲音。': ['无法只听这部视频，暂时改听整部电脑的声音。', 'Cannot listen to this video alone; listening to the whole computer for now.', 'この動画だけを聞き取れないため、一時的にパソコン全体の音声を聞き取ります。', '이 동영상만 들을 수 없어 잠시 컴퓨터 전체 소리를 듣습니다.'],
    '字體大小': ['字体大小', 'Font size', '文字サイズ', '글자 크기'],
    '顯示位置': ['显示位置', 'Position', '表示位置', '표시 위치'],
    '靠近底部': ['靠近底部', 'Near the bottom', '下端寄り', '하단 근처'],
    '稍微提高': ['稍微提高', 'Slightly higher', '少し上', '조금 위'],
    '畫面中下方': ['画面中下方', 'Lower middle', '画面の中央下', '화면 중하단'],
    '翻譯語言': ['翻译语言', 'Translate to', '翻訳先', '번역 언어'],
    '字幕顯示': ['字幕显示', 'Caption display', '字幕表示', '자막 표시 방식'],
    '單組字幕': ['单组字幕', 'Single caption', '1組の字幕', '단일 자막'],
    '四組字幕': ['四组字幕', 'Caption history', '4組の字幕', '자막 기록'],
    '重新開始字幕後套用': ['重新开始字幕后生效', 'Restart captions to apply', '字幕を再開すると適用されます', '자막을 다시 시작하면 적용됩니다'],
    '重設字幕框位置': ['重置字幕框位置', 'Reset caption box position', '字幕枠の位置をリセット', '자막 상자 위치 초기화'],
    '字幕執行中': ['字幕运行中', 'Captions running', '字幕を実行中', '자막 실행 중'],
    '字幕未啟動': ['字幕未启动', 'Captions are off', '字幕は停止中です', '자막이 꺼져 있습니다'],
    '正在停止字幕…': ['正在停止字幕…', 'Stopping captions…', '字幕を停止しています…', '자막을 중지하는 중…'],
    '無法取得字幕狀態': ['无法获取字幕状态', 'Caption status unavailable', '字幕の状態を取得できません', '자막 상태를 가져올 수 없습니다'],
    '按上方的「開始即時翻譯」。': ['按上方的「开始实时翻译」。', 'Press “Start live translation” above.', '上の「ライブ翻訳を開始」を押してください。', '위의 “실시간 번역 시작”을 누르세요.'],
    'VocaLume 字幕（執行中）': ['VocaLume 字幕（运行中）', 'VocaLume captions (running)', 'VocaLume 字幕（実行中）', 'VocaLume 자막 (실행 중)'],
    '字幕外觀': ['字幕外观', 'Caption appearance', '字幕の外観', '자막 모양'],
    "字幕模式": ["字幕模式", "Caption preset", "字幕プリセット", "자막 프리셋"],
    "增強即時模式": ["增强实时模式", "Enhanced live", "強化リアルタイム", "향상된 실시간"],
    "原創模式": ["原创模式", "Original", "オリジナル", "원본"],
    "原創：上游 VocaLume 的單句字幕，不自動加入直播名稱。": ["原创：上游 VocaLume 的单句字幕，不自动加入直播名称。", "Original: upstream VocaLume single captions, without automatic stream names.", "オリジナル：元の VocaLume の 1 文字幕。配信者名などは自動で追加しません。", "원본: 기존 VocaLume의 한 문장 자막이며 방송 이름을 자동으로 추가하지 않습니다."],
    "增強：兩句滾動字幕、自動直播名稱、即時譯文、換直播自動延續。": ["增强：两句滚动字幕、自动直播名称、即时译文、换直播自动延续。", "Enhanced: two rolling sentences, automatic stream names, live translations, continues on the next stream.", "強化：2 文のローリング字幕、配信名の自動認識、ライブ翻訳、次の配信でも継続。", "향상: 두 문장 롤링 자막, 방송 이름 자동 인식, 실시간 번역, 다음 방송에서도 계속."],
    "字幕已改由桌面 App 懸浮窗顯示": ["字幕已改由桌面 App 悬浮窗显示", "Captions moved to the desktop App's floating window", "字幕はデスクトップアプリのフローティングウィンドウに移動しました", "자막이 데스크톱 앱의 플로팅 창으로 이동했습니다"],
    "無法切換 YouTube CC": ["无法切换 YouTube CC", "Could not switch YouTube CC", "YouTube CC を切り替えられませんでした", "YouTube CC를 전환할 수 없습니다"],
    "無法開始 YouTube CC": ["无法开始 YouTube CC", "Could not start YouTube CC", "YouTube CC を開始できませんでした", "YouTube CC를 시작할 수 없습니다"],
    "開啟時，正在看的 YouTube 影片與直播會在播放器顯示字幕；關閉或離開 YouTube 時，字幕改由桌面 App 懸浮窗顯示。": ["开启时，正在看的 YouTube 视频与直播会在播放器显示字幕；关闭或离开 YouTube 时，字幕改由桌面 App 悬浮窗显示。", "When on, the YouTube video or stream you are watching shows captions in the player; when off or away from YouTube, the desktop App's floating window shows them.", "オンにすると、見ている YouTube 動画や配信のプレーヤーに字幕を表示します。オフのときや YouTube 以外では、デスクトップアプリのフローティングウィンドウに表示します。", "켜면 보고 있는 YouTube 동영상과 라이브의 플레이어에 자막이 표시됩니다. 끄거나 YouTube를 벗어나면 데스크톱 앱 플로팅 창에 표시됩니다."],
    '背景顏色': ['背景颜色', 'Background color', '背景色', '배경 색상'],
    '黑色': ['黑色', 'Black', '黒', '검정'],
    '深灰': ['深灰', 'Dark gray', '濃いグレー', '진회색'],
    '海軍藍': ['海军蓝', 'Navy', 'ネイビー', '남색'],
    '透明': ['透明', 'Transparent', '透明', '투명'],
    '自訂': ['自定义', 'Custom', 'カスタム', '사용자 지정'],
    '背景不透明度': ['背景不透明度', 'Background opacity', '背景の不透明度', '배경 불투명도'],
    '垂直位置': ['垂直位置', 'Height from bottom', '縦の位置', '세로 위치'],
    '文字顯示': ['文字显示', 'Text shown', '表示する文字', '표시할 텍스트'],
    '雙語（原文＋翻譯）': ['双语（原文＋翻译）', 'Bilingual (original + translation)', '2 言語（原文＋翻訳）', '이중 언어 (원문 + 번역)'],
    '只顯示翻譯': ['只显示翻译', 'Translation only', '翻訳のみ', '번역만'],
    '顯示行數': ['显示行数', 'Lines shown', '表示する行数', '표시 줄 수'],
    '1 組': ['1 组', '1 pair', '1 組', '1쌍'],
    '2 組': ['2 组', '2 pairs', '2 組', '2쌍'],
    '桌面系統聲音（完整全螢幕）': ['桌面系统声音（完整全屏）', 'Desktop system audio (true fullscreen)', 'デスクトップのシステム音声（完全な全画面）', '데스크톱 시스템 오디오 (완전한 전체 화면)'],
    'YouTube CC（完整全螢幕）': ['YouTube CC（完整全屏）', 'YouTube CC (true fullscreen)', 'YouTube CC（完全な全画面）', 'YouTube CC (완전한 전체 화면)'],
    '分頁聲音（Chrome 分頁擷取）': ['标签页声音（Chrome 标签页捕获）', 'Tab audio (Chrome tab capture)', 'タブの音声（Chrome のタブキャプチャ）', '탭 오디오 (Chrome 탭 캡처)'],
    '自動：CC＋分頁聲音（分頁擷取）': ['自动：CC＋标签页声音（标签页捕获）', 'Auto: CC + tab audio (tab capture)', '自動：CC＋タブの音声（タブキャプチャ）', '자동: CC + 탭 오디오 (탭 캡처)'],
    '會使用 Chrome 分頁擷取：分頁顯示擷取圖示，全螢幕只在視窗內。': ['会使用 Chrome 标签页捕获：标签页显示捕获图标，全屏只在窗口内。', 'Uses Chrome tab capture: the tab shows a capture icon and fullscreen stays inside the window.', 'Chrome のタブキャプチャを使います。タブにキャプチャのアイコンが表示され、全画面はウィンドウ内に限られます。', 'Chrome 탭 캡처를 사용합니다. 탭에 캡처 아이콘이 표시되고 전체 화면은 창 안에서만 됩니다.'],
    '不使用分頁擷取，可用 YouTube 完整全螢幕。': ['不使用标签页捕获，可用 YouTube 完整全屏。', 'No tab capture: YouTube’s true fullscreen works.', 'タブキャプチャを使わないため、YouTube の完全な全画面が使えます。', '탭 캡처를 사용하지 않아 YouTube의 완전한 전체 화면을 쓸 수 있습니다.'],
    '正在啟動字幕…': ['正在启动字幕…', 'Starting captions…', '字幕を開始しています…', '자막을 시작하는 중…'],
    '字幕在另一個分頁執行中': ['字幕在另一个标签页运行中', 'Captions are running in another tab', '字幕は別のタブで実行中です', '자막이 다른 탭에서 실행 중입니다'],
    '按「開始即時翻譯」會改到這個分頁。': ['按「开始实时翻译」会改到这个标签页。', 'Press “Start live translation” to move them to this tab.', '「ライブ翻訳を開始」を押すとこのタブに切り替わります。', '“실시간 번역 시작”을 누르면 이 탭으로 옮깁니다.'],
    '已由較新的開始或停止要求取代': ['已由较新的开始或停止请求取代', 'Replaced by a newer start or stop request', '新しい開始または停止の操作に置き換えられました', '더 새로운 시작 또는 중지 요청으로 대체되었습니다'],
    '正在完成剩餘字幕，請稍候再開始': ['正在完成剩余字幕，请稍候再开始', 'Finishing the remaining captions. Start again in a moment.', '残りの字幕を仕上げています。少し待ってから開始してください。', '남은 자막을 마무리하는 중입니다. 잠시 후 다시 시작하세요.'],
    '字幕來源': ['字幕来源', 'Caption source', '字幕ソース', '자막 소스'],
    '自動': ['自动', 'Auto', '自動', '자동'],
    '分頁聲音': ['标签页声音', 'Tab audio', 'タブの音声', '탭 오디오'],
    '桌面系統聲音': ['桌面系统声音', 'Desktop system audio', 'デスクトップのシステム音声', '데스크톱 시스템 오디오'],
    '請在桌面 App 的音訊來源選「系統音訊」，再按開始。': ['请在桌面 App 的音频来源选择「系统音频」，再按开始。', 'In the desktop app, set the audio source to System audio, then start again.', 'デスクトップアプリの音声ソースを「システム音声」にしてから開始してください。', '데스크톱 앱의 오디오 소스를 “시스템 오디오”로 설정한 뒤 다시 시작하세요.'],
    '桌面 App 的字幕語言和 Chrome 設定不同。請選相同語言後再按開始。': ['桌面 App 的字幕语言与 Chrome 设置不同。请选择相同语言后再开始。', 'The desktop app uses different caption languages. Choose the same languages, then start again.', 'デスクトップアプリの字幕言語が Chrome の設定と異なります。同じ言語にしてから開始してください。', '데스크톱 앱의 자막 언어가 Chrome 설정과 다릅니다. 같은 언어로 맞춘 뒤 다시 시작하세요.'],
    '這版 VocaLume 桌面 App 不支援「桌面系統聲音」。請更新桌面 App，或在字幕來源改選其他方式。': ['这版 VocaLume 桌面 App 不支持「桌面系统声音」。请更新桌面 App，或在字幕来源改选其他方式。', 'This VocaLume desktop app does not support desktop system audio. Update the desktop app, or choose another caption source.', 'この VocaLume デスクトップアプリは「デスクトップのシステム音声」に対応していません。アプリを更新するか、別の字幕ソースを選んでください。', '이 VocaLume 데스크톱 앱은 “데스크톱 시스템 오디오”를 지원하지 않습니다. 앱을 업데이트하거나 다른 자막 소스를 선택하세요.'],
    '找不到 VocaLume 桌面 App 的連線。請安裝並開啟桌面 App，完成擴充功能連線設定後再試。': ['找不到 VocaLume 桌面 App 的连接。请安装并打开桌面 App，完成扩展连接设置后再试。', 'The VocaLume desktop app connection was not found. Install and open the desktop app, finish connecting the extension, then try again.', 'VocaLume デスクトップアプリとの接続が見つかりません。アプリをインストールして開き、拡張機能の接続設定を済ませてから再試行してください。', 'VocaLume 데스크톱 앱 연결을 찾을 수 없습니다. 앱을 설치해 열고 확장 프로그램 연결 설정을 마친 뒤 다시 시도하세요.'],
    'VocaLume 桌面 App 沒有回應。請確認桌面 App 已開啟後再試。': ['VocaLume 桌面 App 没有响应。请确认桌面 App 已打开后再试。', 'The VocaLume desktop app is not responding. Make sure it is open, then try again.', 'VocaLume デスクトップアプリが応答しません。アプリが開いていることを確認して再試行してください。', 'VocaLume 데스크톱 앱이 응답하지 않습니다. 앱이 열려 있는지 확인한 뒤 다시 시도하세요.'],
    '另一個字幕工作已經開始。請先停止該工作，再啟動分頁字幕。': ['另一个字幕工作已经开始。请先停止该工作，再启动标签页字幕。', 'Another caption job is already running. Stop it first, then start captions for this tab.', '別の字幕処理がすでに実行中です。先に停止してから、このタブの字幕を開始してください。', '다른 자막 작업이 이미 실행 중입니다. 먼저 중지한 뒤 이 탭의 자막을 시작하세요.'],
    '桌面 App 沒有開始系統聲音收音，請開啟 VocaLume 桌面 App 檢查後重試。': ['桌面 App 没有开始系统声音收音，请打开 VocaLume 桌面 App 检查后重试。', 'The desktop app did not start capturing system audio. Open the VocaLume desktop app, check it, and try again.', 'デスクトップアプリがシステム音声の取得を開始しませんでした。VocaLume デスクトップアプリを確認して再試行してください。', '데스크톱 앱이 시스템 오디오 캡처를 시작하지 않았습니다. VocaLume 데스크톱 앱을 확인한 뒤 다시 시도하세요.'],
    '開始即時翻譯': ['开始实时翻译', 'Start live translation', 'ライブ翻訳を開始', '실시간 번역 시작'],
    '停止即時翻譯': ['停止实时翻译', 'Stop live translation', 'ライブ翻訳を停止', '실시간 번역 중지'],
    '無法開始語音': ['无法开始语音字幕', 'Could not start captions', '字幕を開始できません', '자막을 시작할 수 없습니다'],
    '無法停止語音': ['无法停止语音字幕', 'Could not stop captions', '字幕を停止できません', '자막을 중지할 수 없습니다'],
    '正在切換，請稍候': ['正在切换，请稍候', 'Switching, please wait', '切り替え中です。お待ちください', '전환 중입니다. 잠시 기다려 주세요'],
    '開始／停止快捷鍵：{shortcut}（全螢幕也可用）': ['开始／停止快捷键：{shortcut}（全屏也可用）', 'Start/stop shortcut: {shortcut} (works in fullscreen)', '開始／停止のショートカット：{shortcut}（全画面でも使えます）', '시작/중지 단축키: {shortcut} (전체 화면에서도 사용 가능)'],
    '尚未設定快捷鍵，可到 chrome://extensions/shortcuts 設定。': ['尚未设置快捷键，可在 chrome://extensions/shortcuts 设置。', 'No shortcut is set. Set one at chrome://extensions/shortcuts.', 'ショートカットが未設定です。chrome://extensions/shortcuts で設定できます。', '단축키가 설정되지 않았습니다. chrome://extensions/shortcuts 에서 설정하세요.'],
    '請按 {shortcut} 開始分頁聲音字幕；授權後，這個按鈕在此頁也能使用。': ['请按 {shortcut} 开始标签页声音字幕；授权后，此按钮在本页也能使用。', 'Press {shortcut} to start tab-audio captions. After that, this button also works on this page.', '{shortcut} を押すとタブ音声の字幕を開始します。その後はこのページでこのボタンも使えます。', '{shortcut} 를 눌러 탭 오디오 자막을 시작하세요. 그 후에는 이 페이지에서 이 버튼도 사용할 수 있습니다.'],
    '已開始即時翻譯': ['已开始实时翻译', 'Live translation started', 'ライブ翻訳を開始しました', '실시간 번역을 시작했습니다'],
    '已停止即時翻譯': ['已停止实时翻译', 'Live translation stopped', 'ライブ翻訳を停止しました', '실시간 번역을 중지했습니다'],
    '請先在影片分頁點一下翻譯助手圖示，再按開始語音。': ['此分页尚未授权截取声音：请点一次工具栏的 VocaLume 图标，或在设置中改用 YouTube CC。', 'Chrome has not allowed audio capture on this tab yet. Click the VocaLume toolbar icon once, or switch the caption source to YouTube CC.', 'このタブの音声取得はまだ許可されていません。ツールバーの VocaLume アイコンを一度クリックするか、字幕ソースを YouTube CC に切り替えてください。', '이 탭의 오디오 캡처가 아직 허용되지 않았습니다. 도구 모음의 VocaLume 아이콘을 한 번 누르거나 자막 소스를 YouTube CC로 바꾸세요.']
  };

  function resolve(preference) {
    if (locales.includes(preference)) return preference;
    if (locales.includes(region?.locale)) return region.locale;
    for (const language of navigator.languages?.length ? navigator.languages : [navigator.language]) {
      if (/^zh(?:-|$)/i.test(language)) return /^zh-(?:CN|SG|Hans)(?:-|$)/i.test(language) ? 'zh-CN' : 'zh-TW';
      const base = String(language).toLowerCase().split('-')[0];
      if (locales.includes(base)) return base;
    }
    return 'en';
  }

  const bound = new WeakMap();
  const changed = new Set();
  let preference, region;
  const locale = () => resolve(preference);
  const text = value => messages[value]?.[locales.indexOf(locale()) - 1] ?? value;
  function label(code, zh) {
    if (locale() === 'zh-TW') return zh;
    if (locale() === 'zh-CN') return ({ko: '韩', de: '德', it: '意', vi: '越', id: '印尼'})[code] ?? zh;
    return code.toUpperCase();
  }
  function render(element, property, read) {
    const value = read();
    if (property === 'textContent') {
      const first = element.firstChild;
      if (first?.nodeType === 3) {
        if (first.nodeValue !== value) first.nodeValue = value;
      } else if (element.textContent !== value) element.textContent = value;
    } else if (element.getAttribute(property) !== value) element.setAttribute(property, value);
  }
  function bind(element, value, property = 'textContent') {
    let fields = bound.get(element);
    if (!fields) {
      fields = new Map();
      bound.set(element, fields);
      element.setAttribute('data-vocalume-ui', '');
    }
    if (fields.get(property)?.value === value) return;
    const read = typeof value === 'function' ? value : () => text(value);
    fields.set(property, {value, read});
    render(element, property, read);
  }
  function refresh() {
    for (const element of document.querySelectorAll('[data-vocalume-ui]')) {
      for (const [property, {read}] of bound.get(element) ?? []) render(element, property, read);
    }
  }
  function refreshRegion() {
    if (!locales.includes(preference) && window.top === window) {
      chrome.runtime?.sendMessage({type: 'ui-language-region'}).catch(() => {});
    }
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || (!changes[key] && !changes[regionKey])) return;
    if (changes[key]) {
      changed.add(key);
      preference = changes[key].newValue;
      refreshRegion();
    }
    if (changes[regionKey]) {
      changed.add(regionKey);
      region = changes[regionKey].newValue;
    }
    refresh();
  });
  chrome.storage.local.get([key, regionKey]).then(settings => {
    if (!changed.has(key)) preference = settings[key];
    if (!changed.has(regionKey)) region = settings[regionKey];
    refresh();
    refreshRegion();
  }).catch(() => {});
  window.addEventListener('languagechange', refresh);
  globalThis.VocaLumePageLanguage = {text, label, bind};
})();
