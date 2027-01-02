import test from 'node:test';
import assert from 'node:assert/strict';
import { translatePopupStatus } from '../popup-locale.mjs';
import { translateUiText } from '../ui-language.mjs';

test('the browser model selector explains both precision choices in the active UI language', () => {
  const text = ['瀏覽器辨識模型', 'Whisper Small · FP32（預設）', 'Whisper Small · FP16（支援時試用）'];
  for (const [locale, terms] of Object.entries({
    'zh-TW': ['瀏覽器', '預設', '支援'],
    'zh-CN': ['浏览器', '默认', '支持'],
    en: ['Browser', 'default', 'supported'],
    ja: ['ブラウザー', '既定', '対応'],
    ko: ['브라우저', '기본값', '지원']
  })) {
    const labels = text.map(value => translateUiText(value, locale));
    for (const [i, term] of terms.entries()) assert.ok(labels[i].includes(term), labels[i]);
    assert.ok(labels[1].includes('FP32') && labels[2].includes('FP16'));
  }
});

test('Whisper preference and actual fallback are separate localized statuses', () => {
  for (const [language, [setting, fallback]] of Object.entries({
    'zh-TW': ['辨識設定', '回到 FP32'],
    'zh-CN': ['识别设置', '回退到 FP32'],
    en: ['recognition settings', 'Switched whisper-small to FP32'],
    ja: ['音声認識設定', 'FP32 に切り替えました'],
    ko: ['음성 인식 설정', 'FP32로 전환했습니다']
  })) {
    const saved = translatePopupStatus('已儲存 Whisper 辨識設定，下次使用時套用', language);
    assert.ok(saved.includes('Whisper') && saved.includes(setting), saved);
    const ready = translatePopupStatus('whisper-small 已回到 FP32，等待人聲', language);
    assert.ok(ready.includes('whisper-small') && ready.includes(fallback), ready);
  }
});

test('model recovery localizes the reason and offers the available action after automatic stop', () => {
  const expected = {
    'zh-TW': ['模型載入逾時', '請重新開始字幕'],
    'zh-CN': ['模型加载超时', '请重新开始字幕'],
    en: ['Model loading timed out', 'Start captions again.'],
    ja: ['モデルの読み込みがタイムアウトしました', '字幕を再開してください。'],
    ko: ['모델을 불러오는 시간이 초과되었습니다', '자막을 다시 시작하세요.']
  };
  for (const [language, [reason, action]] of Object.entries(expected)) {
    const retry = translatePopupStatus('模型載入逾時，250 毫秒後進行第 1/2 次復原…', language);
    assert.ok(retry.includes(reason) && retry.includes('250') && retry.includes('1/2'), retry);
    const stopped = translatePopupStatus('提示：模型載入逾時；自動復原已達上限，請重新開始字幕', language);
    assert.ok(stopped.includes(reason) && stopped.endsWith(action), stopped);
    assert.doesNotMatch(stopped, /停止|Stop|중지/);
  }
});

test('redacted download errors keep the HTTP status and localized recovery instructions', () => {
  const messages = {
    'zh-TW': ['下載來源拒絕存取', '模型下載失敗', '請重新開始字幕'],
    'zh-CN': ['下载来源拒绝访问', '模型下载失败', '请重新开始字幕'],
    en: ['Download source denied access', 'Model download failed', 'Start captions again.'],
    ja: ['ダウンロード元がアクセスを拒否しました', 'モデルのダウンロードに失敗しました', '字幕を再開してください。'],
    ko: ['다운로드 서버가 접근을 거부했습니다', '모델 다운로드에 실패했습니다', '자막을 다시 시작하세요.']
  };
  for (const [language, [access, failure, action]] of Object.entries(messages)) {
    const retry = translatePopupStatus('模型下載失敗（HTTP 429），500 毫秒後進行第 2/2 次復原…', language);
    assert.ok([failure, 'HTTP 429', '500', '2/2'].every(part => retry.includes(part)), retry);
    const stopped = translatePopupStatus('提示：下載來源拒絕存取（HTTP 403）；自動復原已達上限，請重新開始字幕', language);
    assert.ok(stopped.includes(access) && stopped.includes('HTTP 403') && stopped.endsWith(action), stopped);
  }
});

test('keep unknown model details and localize the disabled notice', () => {
  assert.equal(translatePopupStatus('提示：ERR_X42，250 毫秒後進行第 1/2 次復原…', 'en'),
    'Notice: ERR_X42. Recovery attempt 1/2 in 250 ms…');
  assert.equal(translatePopupStatus('VocaLume 已關閉。所有網站的頁面翻譯、字幕與快捷鍵都已暫停。', 'zh-CN'),
    'VocaLume 已关闭。所有网站的页面翻译、字幕与快捷键都已暂停。');
});

test('first-use downloads are distinct from ordinary loading in all five locales', () => {
  for (const [locale, download] of Object.entries({ 'zh-TW': '下載', 'zh-CN': '下载', en: 'download', ja: 'ダウンロード', ko: '다운로드' })) {
    const first = translatePopupStatus('正在載入桌面模型，首次可能需要下載…', locale);
    assert.ok(first.includes(download), first);
    assert.notEqual(first, translatePopupStatus('正在載入桌面模型', locale));
  }
  assert.equal(translatePopupStatus('提示：本機語音辨識已中斷，請檢查模型後重新開始字幕', 'en'),
    'Notice: Local speech recognition stopped. Check the model and restart captions.')
  assert.equal(translatePopupStatus('等待桌面 App 啟動字幕…', 'en'), 'Waiting for the desktop app to start captions…');
});

test('unsupported tab audio is explained in all five popup languages', () => {
  const detail = '這個瀏覽器（例如 Firefox）不支援擷取分頁聲音。網頁、聊天室與選取文字翻譯仍可使用；分頁字幕請改用 Chrome、Edge 或 Opera。';
  const reasons = {
    'zh-TW': '不支援擷取分頁聲音',
    'zh-CN': '不支持捕获标签页音频',
    en: 'cannot capture tab audio',
    ja: 'タブの音声を取得できません',
    ko: '탭 오디오를 캡처할 수 없습니다'
  };
  for (const [locale, reason] of Object.entries(reasons)) {
    const status = translatePopupStatus('提示：' + detail, locale);
    assert.ok(status.includes(reason), status);
    for (const browser of ['Firefox', 'Chrome', 'Edge', 'Opera']) assert.ok(status.includes(browser), status);
  }
});
