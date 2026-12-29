// Shared by isolated content scripts, the popup and the desktop subtitle UI.
// All choices use local faces. No font inventory, network service or font permission.
(() => {
  if (globalThis.VocaLumeCaptionFonts) return;
  const options = Object.freeze([
    ['auto', '依語言自動'], ['sans', '黑體'], ['serif', '明體／宋體'],
    ['rounded', '圓體'], ['kai', '楷體'], ['mono', '等寬字體'], ['local:', '指定字體']
  ].map(Object.freeze));
  const ids = new Set(options.map(([id]) => id));
  const localName = value => typeof value === 'string' && value.startsWith('local:') &&
    value.length <= 70 && /^[\p{L}\p{N}\p{M} ._+-]*$/u.test(value.slice(6))
    ? value.slice(6) : undefined;
  const valid = value => ids.has(value) || localName(value) !== undefined;
  const normalize = value => valid(value) ? value : 'auto';
  const language = code => code === 'zh' ? 'zh-Hant-TW' : code === 'yue' ? 'yue' :
    typeof code === 'string' && /^[a-z]{2}(?:-[A-Za-z]{2,4}){0,2}$/.test(code) ? code : '';
  const tc = '"PingFang TC", "Microsoft JhengHei UI", "Microsoft JhengHei", "Noto Sans TC", "Noto Sans CJK TC", sans-serif';
  const jp = '"Hiragino Sans", "Yu Gothic UI", "Yu Gothic", "Meiryo", "Noto Sans JP", "Noto Sans CJK JP", sans-serif';
  const kr = '"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", "Noto Sans CJK KR", sans-serif';
  const stacks = {
    sans: ['"Helvetica Neue", "Segoe UI", Arial, sans-serif', tc, jp, kr],
    serif: ['Georgia, "Times New Roman", serif',
      '"Songti TC", "PMingLiU", "Noto Serif TC", "Noto Serif CJK TC", serif',
      '"Hiragino Mincho ProN", "Yu Mincho", "MS PMincho", "Noto Serif JP", "Noto Serif CJK JP", serif',
      '"AppleMyungjo", "Batang", "Noto Serif KR", "Noto Serif CJK KR", serif'],
    rounded: ['ui-rounded, "Arial Rounded MT Bold", sans-serif',
      '"Yuanti TC", "Hannotate TC", "jf open 粉圓", ' + tc,
      '"Hiragino Maru Gothic ProN", "Yu Gothic", "M PLUS Rounded 1c", ' + jp,
      '"Gulim", ' + kr],
    kai: ['"Kaiti TC", "DFKai-SB", "STKaiti", "KaiTi", serif',
      '"Kaiti TC", "BiauKai", "DFKai-SB", "TW-Kai", ' + tc,
      '"Yu Kyokasho", "Hiragino Mincho ProN", "Yu Mincho", serif', '"Gungsuh", "Batang", serif'],
    mono: ['ui-monospace, Menlo, Consolas, monospace', '"Noto Sans Mono CJK TC", "MingLiU", monospace',
      '"Osaka-Mono", "MS Gothic", "Noto Sans Mono CJK JP", monospace', '"GulimChe", "Noto Sans Mono CJK KR", monospace']
  };
  function family(choice, code, dyslexia = false) {
    const tag = language(code);
    const index = tag === 'yue' || /^zh-(?:Hant(?:-TW)?|TW)$/i.test(tag) ? 1 : /^ja\b/.test(tag) ? 2 : /^ko\b/.test(tag) ? 3 : 0;
    const value = normalize(choice);
    const name = localName(value)?.trim();
    const fallback = stacks.sans[index];
    const fonts = name ? '"' + name + '", ' + fallback :
      value === 'auto' || value.startsWith('local:') ? (index === 1 ? tc : undefined) : stacks[value][index];
    return fonts && dyslexia ? '"Atkinson Hyperlegible", "Noto Sans", ' + fonts : fonts;
  }
  // Suggestions only; never enumerate fonts installed on a user's device.
  const suggestions = Object.freeze(['PingFang TC', 'Heiti TC', 'Songti TC', 'Kaiti TC', 'Hiragino Sans',
    'Hiragino Mincho ProN', 'Hiragino Maru Gothic ProN', 'Microsoft JhengHei', 'DFKai-SB', 'Yu Gothic',
    'Meiryo', 'Noto Sans TC', 'Noto Serif TC', 'Noto Sans JP', 'Noto Serif JP', 'Arial', 'Menlo', 'Consolas']);
  globalThis.VocaLumeCaptionFonts = Object.freeze({ options, suggestions, language, valid, normalize, localName, family });
})();
