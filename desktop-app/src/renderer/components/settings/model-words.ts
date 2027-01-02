import { uiLocale } from '../../ui-language'

const vocabulary = {
  sense:['Compact multilingual recognition','輕量多語辨識','轻量多语识别','軽量な多言語認識','가벼운 다국어 인식'],
  haas8:['Japanese · higher precision weights','日文專用，保留較高的權重精度','日语专用，保留较高的权重精度','日本語専用・高精度の重み','일본어 전용 · 높은 가중치 정밀도'],
  haas5:['Japanese · smaller than Q8','日文專用，比 Q8 省空間','日语专用，比 Q8 省空间','日本語専用・Q8 より小容量','일본어 전용 · Q8보다 작은 용량'],
  turbo:['Multilingual Whisper for live captions','多語即時字幕，適合常切換語言','多语实时字幕，适合常切换语言','複数言語のリアルタイム字幕向け','다국어 실시간 자막용'],
  kotoba:['Whisper tuned for Japanese speech','針對日語語音調校的 Whisper','针对日语语音调校的 Whisper','日本語音声に特化した Whisper','일본어 음성에 특화된 Whisper'],
  base:['Smallest download for English or Mandarin','英語或國語可選，下載量最小','英语或普通话可选，下载量最小','英語・中国語向けの最小容量モデル','영어와 중국어용 최소 용량 모델'],
  zipko:['Compact Korean speech model','韓語專用，下載量小','韩语专用，下载量小','小容量の韓国語専用モデル','용량이 작은 한국어 전용 모델'],
  qasr:['One download for all five languages','下載一份就能供五種語言共用','下载一份即可供五种语言共用','1 回のダウンロードで 5 言語に対応','한 번 다운로드로 5개 언어 지원'],
  plamo:['Smaller download for text translation','文字翻譯，下載量比 Hy-MT3 小','文本翻译，下载量比 Hy-MT3 小','Hy-MT3 より小容量の翻訳モデル','Hy-MT3보다 용량이 작은 번역 모델'],
  hymt:['Supports colloquial Cantonese output','支援翻成口語粵語','支持翻成口语粤语','広東語の話し言葉への翻訳に対応','광둥어 구어체 번역 지원'],
  managed: ['Managed by your organization','由組織管理','由组织管理','組織が管理','조직에서 관리'],
  managedSpeech: [
    'Your organization manages speech recognition. Saved language choices are kept but do not apply.',
    '語音辨識由組織管理。各語言已指定的辨識模型會保留，暫不套用。',
    '语音识别由组织管理。各语言已指定的识别模型会保留，暂不应用。',
    '音声認識は組織が管理しています。言語別のモデル設定は保存されますが、適用されません。',
    '조직에서 음성 인식을 관리합니다. 언어별 모델 설정은 유지되지만 적용되지 않습니다.'
  ],
  liveAudio: [
    'Starting live translation will send audio to {provider}. Choosing local models does not turn off cloud interpretation.',
    '開始即時翻譯後，音訊會傳送至 {provider}。選用本機模型後，雲端即時口譯仍會保持開啟。',
    '开始实时翻译后，音频会发送至 {provider}。选择本地模型后，云端实时口译仍会保持开启。',
    'リアルタイム翻訳を始めると、音声が {provider} に送信されます。ローカルモデルを選択してもクラウド通訳は有効なままです。',
    '실시간 번역을 시작하면 오디오가 {provider}로 전송됩니다. 로컬 모델을 선택해도 클라우드 통역은 계속 켜져 있습니다.'
  ],
  routingPaused: [
    'Routing is inactive. It requires translation to be on, a non-Cantonese target and two different translators.',
    '目前不分流。請開啟翻譯、選擇廣東話以外的目標語言，並使用兩個不同的翻譯器。',
    '当前不分流。请开启翻译、选择粤语以外的目标语言，并使用两个不同的翻译器。',
    '振り分けは無効です。翻訳をオンにし、広東語以外の翻訳先と異なる2つの翻訳エンジンを選んでください。',
    '현재 분기하지 않습니다. 번역을 켜고 광둥어 이외의 대상 언어와 서로 다른 번역 엔진 두 개를 선택하세요.'
  ],
  thresholdOverlap: [
    'Thresholds overlap. Set the short threshold below the long one.',
    '門檻重疊，請將短句門檻設得比長句低。',
    '阈值重叠，请将短句阈值设得比长句低。',
    'しきい値が重なっています。短文の値を長文より小さくしてください。',
    '기준이 겹칩니다. 짧은 문장 기준을 긴 문장 기준보다 낮게 설정하세요.'
  ],
  importModel: ['Import','匯入','导入','読み込む','가져오기'],
  importing: ['Importing','匯入中','正在导入','読み込み中','가져오는 중'],
  importHint: [
    'Import a matching Haas .gguf file. On macOS you can also select an older VocaLume.app. Nothing is uploaded.',
    '請選擇對應的 Haas .gguf 檔。macOS 也可選擇舊版 VocaLume.app。檔案不會上傳。',
    '请选择对应的 Haas .gguf 文件。macOS 也可选择旧版 VocaLume.app。文件不会上传。',
    '対応する Haas の .gguf ファイルを選択してください。macOS では旧版の VocaLume.app も選択できます。ファイルはアップロードされません。',
    '해당 Haas .gguf 파일을 선택하세요. macOS에서는 이전 버전의 VocaLume.app도 선택할 수 있습니다. 파일은 업로드되지 않습니다.'
  ],
  importError: [
    'Could not import Haas. Check the model version (Q5 or Q8) and available disk space.',
    '無法匯入 Haas。請檢查模型版本（Q5 或 Q8）與可用磁碟空間。',
    '无法导入 Haas。请检查模型版本（Q5 或 Q8）和可用磁盘空间。',
    'Haas を読み込めません。モデルの種類（Q5 または Q8）とディスクの空き容量を確認してください。',
    'Haas를 가져올 수 없습니다. 모델 버전(Q5 또는 Q8)과 디스크 여유 공간을 확인하세요.'
  ],
  next:['Save and continue','儲存並繼續','保存并继续','保存して続ける','저장 후 계속'],
  draft:[
    'Closing or choosing “Set up later” discards edits to the language pair and translator. Installed models and saved speech choices stay.',
    '關閉視窗或選「稍後設定」會捨棄語言組合與翻譯器的變更。已安裝的模型與已儲存的辨識選擇會保留。',
    '关闭窗口或选“稍后设置”会放弃语言组合与翻译器的更改。已安装的模型与已保存的识别选择会保留。',
    '画面を閉じるか「あとで設定」を選ぶと、言語ペアと翻訳エンジンの変更は破棄されます。インストール済みのモデルと保存した認識モデルの指定は残ります。',
    '창을 닫거나 ‘나중에 설정’을 선택하면 언어 조합과 번역기 변경이 취소됩니다. 설치한 모델과 저장한 인식 모델 선택은 유지됩니다.'
  ],
  setupError:['Could not finish setup. Try again.','無法完成設定，請重試。','无法完成设置，请重试。','設定を完了できません。再試行してください。','설정을 완료하지 못했습니다. 다시 시도하세요.'],
  models:['Models','模型','模型','モデル','모델'],
  failed:['Download failed','下載失敗','下载失败','ダウンロード失敗','다운로드 실패'],
  unavailable:['Cannot refresh model status.','無法更新模型狀態。','无法更新模型状态。','モデルの状態を更新できません。','모델 상태를 새로 고칠 수 없습니다.'],
  linkError:['Could not open model information.','無法開啟模型介紹。','无法打开模型信息。','モデル情報を開けません。','모델 정보를 열 수 없습니다.'],
  selectionError:['Cannot change recognition. Stop captions and check model availability or administrator settings.','無法變更辨識模型。請停止字幕並檢查模型或管理員設定。','无法更改识别模型。请停止字幕并检查模型或管理员设置。','認識モデルを変更できません。字幕を停止し、モデルと管理者設定を確認してください。','인식 모델을 변경할 수 없습니다. 자막을 중지하고 모델과 관리자 설정을 확인하세요.'],
  skip:['Set up later','稍後設定','稍后设置','あとで設定','나중에 설정'],
  welcome:['Choose your languages','選擇語言','选择语言','言語を選ぶ','언어 선택'],
  intro:['Pick only the models you need. You can change them later in Models.','只下載需要的模型，之後可在「模型」調整。','只下载需要的模型，之后可在“模型”中调整。','必要なモデルだけをダウンロードします。後で「モデル」から変更できます。','필요한 모델만 다운로드하세요. 나중에 모델 설정에서 변경할 수 있습니다.'],
  loadingStatus:['Checking model status…','正在檢查模型狀態…','正在检查模型状态…','モデルの状態を確認中…','모델 상태 확인 중…'],
  title:['Offline models','離線模型','离线模型','オフラインモデル','오프라인 모델'],
  language:['Browse by spoken language','依語音語言瀏覽','按语音语言浏览','音声の言語で探す','음성 언어별로 찾기'],
  browseOnly:[
    'Browsing {language} models. Spoken language stays set to {source}.',
    '正在瀏覽「{language}」模型，收音語言仍為「{source}」。',
    '正在浏览“{language}”模型，输入语言仍为“{source}”。',
    '「{language}」のモデルを表示中です。入力言語は「{source}」のままです。',
    '{language} 모델을 보고 있습니다. 입력 언어는 {source} 설정을 유지합니다.'
  ],
  savedLanguages:['Languages with saved choices','已指定辨識模型的語言','已指定识别模型的语言','認識モデルを指定した言語','인식 모델을 지정한 언어'],
  ja:['Japanese','日文','日语','日本語','일본어'],
  zh:['Mandarin','國語','普通话','中国語（標準語）','표준 중국어'],
  en:['English','英文','英语','英語','영어'],
  ko:['Korean','韓文','韩语','韓国語','한국어'],
  yue:['Cantonese','廣東話','粤语','広東語','광둥어'],
  saved:[
    'Languages can share local models. Downloads keep your saved choices. Automatic recognition may use a newly installed model.',
    '不同語言可共用本機模型。下載會保留已指定的模型。自動選擇時，可能會使用新安裝的辨識模型。',
    '不同语言可共用本地模型。下载会保留已指定的模型。自动选择时，可能会使用新安装的识别模型。',
    '端末のモデルは複数の言語で共有できます。ダウンロードしても指定は変わりません。自動選択では新しい認識モデルが使われる場合があります。',
    '여러 언어에서 로컬 모델을 공유할 수 있습니다. 다운로드해도 기존 선택은 유지됩니다. 자동 선택 시 새로 설치한 인식 모델이 사용될 수 있습니다.'
  ],
  unsupported:['Unsupported on this device','此裝置不支援','此设备不支持','この端末では非対応','이 기기에서 지원되지 않음'],
  invalidChoice:[
    'The saved model cannot recognize this language. Choose another model or use automatic selection.',
    '已儲存的模型不支援這個語言。請改選其他模型或使用自動選擇。',
    '已保存的模型不支持该语言。请改选其他模型或使用自动选择。',
    '保存したモデルはこの言語に対応していません。別のモデルを選ぶか、自動選択に戻してください。',
    '저장된 모델은 이 언어를 지원하지 않습니다. 다른 모델을 선택하거나 자동 선택을 사용하세요.'
  ],
  notInstalled:['Selected · not downloaded','已選擇 · 尚未下載','已选择 · 尚未下载','選択済み・未ダウンロード','선택됨 · 다운로드 필요'],
  applySetup:[
    'Choose “Save and continue” to save the translator selection.',
    '按「儲存並繼續」才會儲存翻譯器選擇。',
    '点击“保存并继续”才会保存翻译器选择。',
    '「保存して続ける」で翻訳エンジンの選択を保存します。',
    '번역기 선택을 저장하려면 ‘저장 후 계속’을 누르세요.'
  ],
  selected:['Selected','已選擇','已选择','選択済み','선택됨'],
  savedFor:['Remembered for this language','此語言已指定','此语言已指定','この言語に設定済み','이 언어에 지정됨'],
  use:['Use','使用','使用','使う','사용'],
  download:['Download','下載','下载','ダウンロード','다운로드'],
  pause:['Pause','暫停','暂停','一時停止','일시 정지'],
  retry:['Retry','重試','重试','再試行','다시 시도'],
  ready:['Installed','已安裝','已安装','インストール済み','설치됨'],
  unassigned:['Installed · not assigned for this language','已安裝 · 未指定給此語言','已安装 · 未指定给此语言','インストール済み・この言語では未指定','설치됨 · 이 언어에 미지정'],
  downloading:['Downloading','下載中','下载中','ダウンロード中','다운로드 중'],
  open:['Model info & license','模型介紹與授權','模型信息与许可','モデル情報とライセンス','모델 정보 및 라이선스'],
  importFailed:['Import failed','匯入失敗','导入失败','インポート失敗','가져오기 실패'],
  fileAccess:[
    'Check read and write permissions for the model files and folders, then retry.',
    '請確認模型檔和資料夾的讀寫權限，再重試。',
    '请检查模型文件和文件夹的读写权限，然后重试。',
    'モデルファイルとフォルダーの読み書き権限を確認し、再試行してください。',
    '모델 파일과 폴더의 읽기 및 쓰기 권한을 확인한 뒤 다시 시도하세요.'
  ],
  diskFull:['Free up disk space, then retry.','請清出磁碟空間後重試。','请释放磁盘空间后重试。','ディスクの空き容量を増やしてから再試行してください。','디스크 공간을 확보한 뒤 다시 시도하세요.'],
  downloadAccess:[
    'The download source denied access. Check the access requirements under “Model info & license”.',
    '下載來源拒絕存取。請在「模型介紹與授權」查看存取條件。',
    '下载来源拒绝访问。请在“模型信息与许可”中查看访问条件。',
    'ダウンロード元にアクセスを拒否されました。「モデル情報とライセンス」で利用条件を確認してください。',
    '다운로드 서버가 접근을 거부했습니다. ‘모델 정보 및 라이선스’에서 이용 조건을 확인하세요.'
  ],
  downloadNetwork:[
    'Could not reach the download source. Check your connection and retry.',
    '無法連線至下載來源。請檢查網路連線後重試。',
    '无法连接到下载来源。请检查网络连接后重试。',
    'ダウンロード元に接続できません。ネットワーク接続を確認し、再試行してください。',
    '다운로드 서버에 연결할 수 없습니다. 네트워크 연결을 확인한 뒤 다시 시도하세요.'
  ],
  error:['Could not complete this action. Check the connection, disk space and model files, then retry.','操作未完成，請檢查網路、剩餘空間與模型檔後重試。','操作未完成，请检查网络、可用空间和模型文件后重试。','ネットワーク、空き容量、モデルファイルを確認し、再試行してください。','네트워크, 디스크 공간, 모델 파일을 확인한 뒤 다시 시도하세요.'],
  speech:['Speech recognition','語音辨識','语音识别','音声認識','음성 인식'],
  auto:['Use automatic selection','改用自動選擇','改用自动选择','自動選択に戻す','자동 선택 사용'],
  installFirst:[
    'After installation, choose “Use” to save a recognizer for this language immediately.',
    '安裝後按「使用」，就會立即為這個語言指定辨識模型。',
    '安装后点击“使用”，即可为此语言指定识别模型。',
    'インストール後に「使う」を押すと、この言語の認識モデルがすぐに保存されます。',
    '설치 후 ‘사용’을 누르면 이 언어의 인식 모델이 바로 저장됩니다.'
  ],
  tip:['“Use” saves a recognizer for this language immediately.','按「使用」會立即記住這個語言的辨識模型。','点击“使用”会立即记住此语言的识别模型。','「使う」でこの言語の認識モデルをすぐ保存します。','사용을 누르면 이 언어의 인식 모델이 바로 저장됩니다.'],
  restoreChoice:[
    'Your choice of {model} is saved. After reinstalling it, you can skip “Use”.',
    '已為這個語言指定 {model}。重新安裝後免再按「使用」。',
    '已为此语言指定 {model}。重新安装后无需再点击“使用”。',
    'この言語には {model} が指定済みです。再インストール後に「使う」を押す必要はありません。',
    '이 언어에 {model} 모델이 지정되어 있습니다. 다시 설치한 뒤 ‘사용’을 다시 누를 필요가 없습니다.'
  ],
  autoSource:[
    'Auto-detect skips language-specific choices. To use this preference, select {language} as the spoken language.',
    '自動偵測不會套用個別語言的指定模型。如要套用，請將收音語言設為「{language}」。',
    '自动检测不会应用单独指定的模型。如需应用，请将输入语言设为“{language}”。',
    '自動検出では言語別の指定は使われません。適用するには入力言語を「{language}」に設定してください。',
    '자동 감지에서는 언어별 지정 모델을 사용하지 않습니다. 적용하려면 입력 언어에서 {language} 항목을 선택하세요.'
  ],
  otherSource:[
    'This choice only applies when the spoken language is {language}.',
    '只有將收音語言設為「{language}」時，才會套用這項指定。',
    '仅当输入语言设为“{language}”时，才会应用此选择。',
    'この指定は入力言語が「{language}」のときだけ適用されます。',
    '이 설정은 입력 언어가 {language}일 때만 적용됩니다.'
  ],
  editSource:['Change spoken language','變更收音語言','更改输入语言','入力言語を変更','입력 언어 변경'],
  missing:['Saved choice · model missing','已指定 · 缺少模型檔','已指定 · 缺少模型文件','指定済み・モデルなし','지정됨 · 모델 파일 없음'],
  remembered:['Saved for {language}','已為「{language}」記住','已为“{language}”保存','「{language}」に保存済み','{language} 설정에 저장됨'],
  text:['Translation · shared across languages','翻譯 · 各語言共用','翻译 · 各语言共用','翻訳 · 全言語共通','번역 · 언어 공통'],
  apply:['Save settings to apply the translation model.','選好翻譯模型後，請儲存設定。','选好翻译模型后，请保存设置。','翻訳モデルを選んだ後、設定を保存してください。','번역 모델을 선택한 후 설정을 저장하세요.'],
  cantonese:['Spoken Cantonese output uses Hy-MT3.','輸出廣東話時使用 Hy-MT3。','输出粤语时使用 Hy-MT3。','広東語の出力には Hy-MT3 を使用します。','광둥어 출력에는 Hy-MT3을 사용합니다.'],
  size:['Approximate download size','預估下載量','预计下载量','推定ダウンロード容量','예상 다운로드 크기'],
  defaults:['No recognizer specified','尚未指定辨識模型','尚未指定识别模型','認識モデルの指定なし','지정된 인식 모델 없음']
}
export const word=(k:keyof typeof vocabulary):string=>vocabulary[k][({en:0,'zh-TW':1,'zh-CN':2,ja:3,ko:4})[uiLocale()]]!
