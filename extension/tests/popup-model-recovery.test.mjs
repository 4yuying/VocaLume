import test from 'node:test';
import assert from 'node:assert/strict';
import { translatePopupStatus } from '../popup-locale.mjs';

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
