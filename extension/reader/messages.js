// Interface copy for the reading tools. Keys are the Traditional Chinese text; each row
// lists 简体中文, English, 日本語, 한국어. Follows the same VocaLume interface-language setting.
(root => {
  if (root.VocaLumeReaderI18n) return;
  const key = 'vocalume.uiLanguage', regionKey = 'vocalume.uiRegionLocale';
  const locales = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko'];
  const messages = {
    '已開啟': ['已开启', 'On', 'オン', '켜짐'],
    '已關閉': ['已关闭', 'Off', 'オフ', '꺼짐'],
    '翻譯已暫停，保留原文與記錄。': ['翻译已暂停，保留原文和记录。', 'Translation paused. Originals and history are kept.', '翻訳を停止しました。原文と履歴は保持されます。', '번역이 중지되었습니다. 원문과 기록은 유지됩니다.'],
    '請在 VocaLume 桌面 App 開啟翻譯。': ['请在 VocaLume 桌面应用中开启翻译。', 'Turn on translation in the VocaLume desktop app.', 'VocaLume デスクトップアプリで翻訳をオンにしてください。', 'VocaLume 데스크톱 앱에서 번역을 켜세요.'],
    '設定未儲存，請重試。': ['设置未保存，请重试。', 'Could not save. Try again.', '設定を保存できませんでした。再試行してください。', '설정을 저장하지 못했습니다. 다시 시도하세요.'],
    '翻譯此頁': ['翻译此页', 'Translate page', 'ページを翻訳', '페이지 번역'],
    '網頁・小說・漫畫・PDF・動畫字幕': ['网页・小说・漫画・PDF・动画字幕', 'Pages, novels, manga, PDFs and video subtitles', 'ページ・小説・漫画・PDF・動画字幕', '웹페이지・소설・만화・PDF・영상 자막'],
    '翻譯畫面上的漫畫': ['翻译画面上的漫画', 'Translate manga on screen', '画面の漫画を翻訳', '화면의 만화 번역'],
    '框選翻譯': ['框选翻译', 'Translate an area', '範囲を選んで翻訳', '영역 번역'],
    '拖曳框選文字。方向鍵移動，按 Enter 選兩角，Esc 取消。': ['拖动框选文字。方向键移动，按 Enter 选两角，Esc 取消。', 'Drag over text or use arrow keys and Enter to set two corners. Esc cancels.', 'ドラッグで範囲を選択。矢印キーで移動、Enter で二隅を指定、Esc で中止。', '드래그하거나 방향키와 Enter로 두 모서리를 선택하세요. Esc로 취소합니다.'],
    '請開啟翻譯，使用桌面模式及本機翻譯引擎。': ['请开启翻译，使用桌面模式和本机翻译引擎。', 'Turn on translation and use desktop mode with a local translator.', '翻訳をオンにし、デスクトップモードでローカル翻訳を使用してください。', '번역을 켜고 데스크톱 모드에서 로컬 번역기를 사용하세요.'],
    '此區域包含輸入欄位，請重新框選。': ['该区域包含输入框，请重新框选。', 'This area contains an input field. Select another area.', '入力欄を含まない範囲を選択してください。', '입력란을 제외한 영역을 선택하세요.'],
    '部分文字未能翻譯，已保留原文。': ['部分文字未能翻译，已保留原文。', 'Some text could not be translated. The original is shown.', '一部のテキストを翻訳できなかったため、原文を表示します。', '일부 텍스트를 번역할 수 없어 원문을 표시합니다.'],
    '已翻譯框選區域，點一下譯文可看原文。': ['已翻译框选区域，点击译文可查看原文。', 'Area translated. Click a translation to see the original.', '選択範囲を翻訳しました。訳文をクリックすると原文を表示します。', '영역을 번역했습니다. 번역을 눌러 원문을 확인하세요.'],
    '清除譯文': ['清除译文', 'Clear translations', '訳文を消す', '번역 지우기'],
    '翻譯此 PDF': ['翻译此 PDF', 'Translate this PDF', 'この PDF を翻訳', '이 PDF 번역'],
    '只看譯文（隱藏原文）': ['只看译文（隐藏原文）', 'Translation only (hide original)', '訳文のみ（原文を隠す）', '번역만 보기(원문 숨김)'],
    '這個網站自動翻譯整頁': ['这个网站自动翻译整页', 'Always translate this site', 'このサイトを自動で翻訳', '이 사이트 자동 번역'],
    '適合連載小說': ['适合连载小说', 'great for web novels', 'Web 小説に便利', '웹소설에 편리'],
    '影片字幕翻譯': ['视频字幕翻译', 'Translate video subtitles', '動画字幕を翻訳', '영상 자막 번역'],
    '字幕只顯示譯文': ['字幕只显示译文', 'Subtitles: translation only', '字幕は訳文のみ', '자막은 번역만'],
    '反白文字時顯示「譯」按鈕': ['选中文字时显示“译”按钮', 'Show a translate button on selected text', '選択時に「訳」ボタンを表示', '텍스트 선택 시 번역 버튼 표시'],
    '小說・漫畫詞彙表（人名、專有名詞）': ['小说・漫画词汇表（人名、专有名词）', 'Novel & manga glossary (names, terms)', '小説・漫画の用語集（人名・固有名詞）', '소설・만화 용어집(이름, 고유명사)'],
    '套用範圍': ['应用范围', 'Apply to', '適用範囲', '적용 범위'],
    '所有網站': ['所有网站', 'All sites', 'すべてのサイト', '모든 사이트'],
    '只有這個網站': ['只有这个网站', 'This site only', 'このサイトのみ', '이 사이트만'],
    '每行一組：原文 → 譯文': ['每行一组：原文 → 译文', 'One per line: original → translation', '1 行に 1 組：原文 → 訳文', '한 줄에 하나: 원문 → 번역'],
    '儲存詞彙': ['保存词汇', 'Save glossary', '用語集を保存', '용어집 저장'],
    '已儲存 {count} 個詞。': ['已保存 {count} 个词。', 'Saved {count} terms.', '{count} 語を保存しました。', '{count}개 용어를 저장했습니다.'],
    '第 {lines} 行格式不對，請用「原文 → 譯文」。': ['第 {lines} 行格式不对，请用“原文 → 译文”。', 'Line {lines}: use “original → translation”.', '{lines} 行目の形式が違います。「原文 → 訳文」で入力してください。', '{lines}번째 줄 형식이 올바르지 않습니다. "원문 → 번역"을 사용하세요.'],
    '也可使用右鍵選單。': ['也可使用右键菜单。', 'You can also right-click.', '右クリックでも使えます。', '오른쪽 클릭도 가능합니다.'],
    '未指派': ['未分配', 'Unassigned', '未割り当て', '미지정'],
    '整頁 {page} · 選取文字 {selection} · 漫畫 {manga}': ['整页 {page} · 选中文字 {selection} · 漫画 {manga}', 'Page {page} · Selection {selection} · Manga {manga}', 'ページ {page} · 選択範囲 {selection} · 漫画 {manga}', '페이지 {page} · 선택 영역 {selection} · 만화 {manga}'],
    '這個頁面不能使用閱讀工具。': ['这个页面不能使用阅读工具。', 'Reading tools are not available on this page.', 'このページでは使えません。', '이 페이지에서는 사용할 수 없습니다.'],
    '請重新整理這個分頁後再試一次。': ['请刷新此标签页后再试。', 'Reload this tab and try again.', 'このタブを再読み込みしてからもう一度お試しください。', '이 탭을 새로고침한 후 다시 시도하세요.'],
    '還原原文': ['还原原文', 'Show original', '原文に戻す', '원문 보기'],
    '雙語對照': ['双语对照', 'Bilingual', '対訳表示', '이중 언어'],
    '只看譯文': ['只看译文', 'Translation only', '訳文のみ', '번역만'],
    '此網站自動翻譯': ['此网站自动翻译', 'Always translate this site', 'このサイトを自動翻訳', '이 사이트 자동 번역'],
    '翻譯中 {done}/{total}': ['翻译中 {done}/{total}', 'Translating {done}/{total}', '翻訳中 {done}/{total}', '번역 중 {done}/{total}'],
    '已收到，正在找要翻譯的文字…': ['已收到，正在找要翻译的文字…', 'Got it, looking for text to translate…', '受け付けました。翻訳する文章を探しています…', '받았습니다. 번역할 글을 찾는 중…'],
    '這頁沒有找到要翻譯的文字。': ['这页没有找到要翻译的文字。', 'No text to translate was found on this page.', 'このページに翻訳する文章が見つかりませんでした。', '이 페이지에서 번역할 글을 찾지 못했습니다.'],
    '翻譯中 {done}/{total}，等待翻譯引擎回應…': ['翻译中 {done}/{total}，等待翻译引擎响应…', 'Translating {done}/{total}, waiting for the translation engine…', '翻訳中 {done}/{total}、翻訳エンジンの応答を待っています…', '번역 중 {done}/{total}, 번역 엔진 응답을 기다리는 중…'],
    '這頁已經是閱讀語言，沒有要翻譯的文字。': ['这页已经是阅读语言，没有要翻译的文字。', 'This page is already in your reading language.', 'このページはすでに読む言語です。翻訳する文章はありません。', '이 페이지는 이미 읽는 언어입니다.'],
    '已翻譯 {done} 段（失敗原因：{error}）': ['已翻译 {done} 段（失败原因：{error}）', '{done} blocks translated (failed: {error})', '{done} 段落を翻訳（失敗の理由：{error}）', '{done}개 문단 번역됨(실패 원인: {error})'],
    '已翻譯 {done}/{total} 段，其餘捲動到時翻譯': ['已翻译 {done}/{total} 段，其余滚动到时翻译', '{done}/{total} blocks translated; the rest translate as you scroll', '{done}/{total} 段落を翻訳、残りはスクロールすると翻訳', '{done}/{total}개 문단 번역됨, 나머지는 스크롤하면 번역'],
    '已翻譯 {done} 段': ['已翻译 {done} 段', '{done} blocks translated', '{done} 段落を翻訳', '{done}개 문단 번역됨'],
    '{failed} 段失敗，點此重試': ['{failed} 段失败，点此重试', '{failed} failed — retry', '{failed} 件失敗・再試行', '{failed}개 실패 · 다시 시도'],
    '關閉': ['关闭', 'Close', '閉じる', '닫기'],
    '翻譯': ['翻译', 'Translate', '翻訳', '번역'],
    '翻譯選取文字': ['翻译选中文字', 'Translate selection', '選択範囲を翻訳', '선택한 텍스트 번역'],
    '複製譯文': ['复制译文', 'Copy translation', '訳文をコピー', '번역 복사'],
    '已複製': ['已复制', 'Copied', 'コピーしました', '복사됨'],
    '翻譯中…': ['翻译中…', 'Translating…', '翻訳中…', '번역 중…'],
    '翻譯失敗，請再試一次。': ['翻译失败，请重试。', 'Translation failed. Try again.', '翻訳に失敗しました。再試行してください。', '번역에 실패했습니다. 다시 시도하세요.'],
    '已經是目標語言。': ['已经是目标语言。', 'Already in your language.', 'すでに訳先の言語です。', '이미 대상 언어입니다.'],
    '正在辨識畫面上的文字…': ['正在识别画面上的文字…', 'Reading text on screen…', '画面の文字を認識中…', '화면의 글자를 읽는 중…'],
    '第一次使用要下載文字辨識模型（23 MB）… {percent}%': ['首次使用需下载文字识别模型（23 MB）… {percent}%', 'Downloading the text recognition model (23 MB)… {percent}%', '文字認識モデル（23 MB）をダウンロード中… {percent}%', '글자 인식 모델(23 MB) 다운로드 중… {percent}%'],
    '找到 {count} 個對話框，翻譯中…': ['找到 {count} 个对话框，翻译中…', 'Found {count} text areas. Translating…', '{count} 個のテキストを検出、翻訳中…', '텍스트 {count}개 발견, 번역 중…'],
    '畫面上沒有找到可翻譯的文字。': ['画面上没有找到可翻译的文字。', 'No text found on screen.', '画面に翻訳できる文字が見つかりません。', '화면에서 번역할 글자를 찾지 못했습니다.'],
    '漫畫翻譯完成：{count} 個對話框。點一下譯文可看原文。': ['漫画翻译完成：{count} 个对话框。点一下译文可看原文。', 'Done: {count} text areas. Click a translation to see the original.', '完了：{count} 個。訳文をクリックすると原文を表示します。', '완료: {count}개. 번역을 누르면 원문이 보입니다.'],
    '無法擷取畫面。請在這個分頁按 VocaLume 圖示、右鍵選單或快捷鍵再試一次。': ['无法截取画面。请在此标签页点击 VocaLume 图标、右键菜单或快捷键再试。', 'Could not capture the screen. Use the VocaLume icon, the right-click menu or the shortcut on this tab.', '画面を取得できません。このタブで VocaLume アイコン、右クリックメニュー、ショートカットから再試行してください。', '화면을 캡처할 수 없습니다. 이 탭에서 VocaLume 아이콘, 오른쪽 클릭 메뉴 또는 단축키로 다시 시도하세요.'],
    '清除漫畫譯文': ['清除漫画译文', 'Clear manga translations', '漫画の訳を消す', '만화 번역 지우기'],
    '字幕翻譯': ['字幕翻译', 'Subtitle translation', '字幕翻訳', '자막 번역'],
    '原文': ['原文', 'Original', '原文', '원문'],
    '譯文': ['译文', 'Translation', '訳文', '번역'],
    '並排': ['并排', 'Side by side', '並べて表示', '나란히'],
    '列印': ['打印', 'Print', '印刷', '인쇄'],
    '開啟檔案': ['打开文件', 'Open file', 'ファイルを開く', '파일 열기'],
    '翻譯 PDF': ['翻译 PDF', 'Translate a PDF', 'PDF を翻訳', 'PDF 번역'],
    '把 PDF 拖進來，或按「開啟檔案」。網頁上的 PDF 可以在 VocaLume 圖示裡按「翻譯此 PDF」，或在連結上按右鍵。': ['把 PDF 拖进来，或点“打开文件”。网页上的 PDF 可以在 VocaLume 图标里点“翻译此 PDF”，或在链接上点右键。', 'Drop a PDF here or choose Open file. For a PDF on the web, use “Translate this PDF” in the VocaLume menu or right-click its link.', 'PDF をここにドロップするか「ファイルを開く」を押してください。Web 上の PDF は VocaLume メニューの「この PDF を翻訳」か、リンクの右クリックから開けます。', 'PDF를 여기에 끌어다 놓거나 "파일 열기"를 누르세요. 웹의 PDF는 VocaLume 메뉴의 "이 PDF 번역" 또는 링크 오른쪽 클릭으로 열 수 있습니다.'],
    '排版會保留在原位；沒有文字層的掃描頁會先在這台電腦上做文字辨識。': ['排版会保留在原位；没有文字层的扫描页会先在这台电脑上做文字识别。', 'The layout stays in place. Scanned pages without a text layer are read with on-device text recognition first.', 'レイアウトはそのまま残ります。テキスト層のないスキャンページは、先にこの端末で文字認識します。', '레이아웃은 그대로 유지됩니다. 텍스트 레이어가 없는 스캔 페이지는 먼저 이 기기에서 글자를 인식합니다.'],
    '請在擴充功能詳細資料開啟「允許存取檔案網址」，或按「開啟檔案」。': ['请在扩展程序详情中开启“允许访问文件网址”，或点“打开文件”。', 'Turn on “Allow access to file URLs” in the extension details, or choose Open file.', '拡張機能の詳細で「ファイルの URL へのアクセスを許可する」をオンにするか、「ファイルを開く」を押してください。', '확장 프로그램 세부정보에서 "파일 URL에 대한 액세스 허용"을 켜거나 "파일 열기"를 누르세요.'],
    '允許 VocaLume 讀取 {site} 的 PDF': ['允许 VocaLume 读取 {site} 的 PDF', 'Allow VocaLume to read PDFs from {site}', 'VocaLume に {site} の PDF の読み取りを許可', 'VocaLume이 {site}의 PDF를 읽도록 허용'],
  };
  let preference, region;
  function locale() {
    if (locales.includes(preference)) return preference;
    if (locales.includes(region?.locale)) return region.locale;
    for (const language of root.navigator?.languages?.length ? root.navigator.languages : [root.navigator?.language || 'en']) {
      if (/^zh(?:-|$)/iu.test(language)) return /^zh-(?:CN|SG|Hans)(?:-|$)/iu.test(language) ? 'zh-CN' : 'zh-TW';
      const base = String(language).toLowerCase().split('-')[0];
      if (locales.includes(base)) return base;
    }
    return 'en';
  }
  function t(text, values = {}) {
    return forLocale(locale(), text, values);
  }
  // The popup can select its next language before storage has notified the
  // reader. Pages and the PDF viewer continue to resolve their own language.
  function forLocale(language, text, values = {}) {
    const index = locales.indexOf(locales.includes(language) ? language : locale());
    const chosen = index > 0 ? messages[text]?.[index - 1] ?? text : text;
    return chosen.replace(/\{(\w+)\}/gu, (_, name) => String(values[name] ?? ''));
  }
  const ready = root.chrome?.storage?.local?.get([key, regionKey]).then(saved => {
    preference = saved[key]; region = saved[regionKey];
  }).catch(() => {});
  root.chrome?.storage?.onChanged?.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[key]) preference = changes[key].newValue;
    if (changes[regionKey]) region = changes[regionKey].newValue;
  });
  root.VocaLumeReaderI18n = Object.freeze({t, forLocale, locale, ready, messages});
})(typeof globalThis !== 'undefined' ? globalThis : window);
