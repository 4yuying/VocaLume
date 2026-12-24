import { Converter, ConverterFactory, Locale } from './vendor/opencc/cn2t.mjs';

const { normalizationChain, conversionChain } = Locale.configs.s2twp;
const [simplifiedDictionaries, taiwanDictionaries] = conversionChain;
let simplifiedCharacters;
let simplifiedToTaiwan;
let traditionalToTaiwan;

function compactTaiwanConverter() {
  // Provider output requested as zh-TW rarely contains unambiguous Simplified
  // characters. Keep the remaining phrase mappings (一只 → 一隻, for example)
  // without building the entire Simplified segmentation trie on this path.
  const ambiguousDictionaries = simplifiedDictionaries.map(dict => dict.split('|').filter(entry => {
    const source = entry.slice(0, entry.indexOf(' '));
    return source && Array.from(source).every(character => !simplifiedCharacters.has(character));
  }).join('|')).filter(Boolean);
  return ConverterFactory(...normalizationChain, ambiguousDictionaries, taiwanDictionaries);
}

/** Convert provider text before putting protected names and literals back. */
export function normalizeTaiwanChinese(output) {
  if (typeof output !== 'string' || !/\p{Script=Han}/u.test(output)) return output;
  simplifiedCharacters ??= new Set(simplifiedDictionaries.at(-1).split('|').flatMap(entry => {
    const [source, ...targets] = entry.split(' ');
    return source && !targets.includes(source) ? [source] : [];
  }));
  for (const character of output) {
    if (simplifiedCharacters.has(character)) {
      simplifiedToTaiwan ??= Converter({ from: 'cn', to: 'twp' });
      return simplifiedToTaiwan(output);
    }
  }
  traditionalToTaiwan ??= compactTaiwanConverter();
  return traditionalToTaiwan(output);
}

// The phrase dictionary was made for Simplified computer texts. In text that is
// already Traditional most entries are ordinary Taiwan words (clock hands 指針,
// a restaurant 菜單), and the longest match ignores word boundaries: 內存 would
// also hit 國內存款, 視頻 would hit 電視頻道. Keep only wording that is not used
// in Taiwan and is not made up of the ends of two ordinary words.
const mainlandWords = new Set(('軟件 硬件 屏幕 網絡 芯片 塑料 U盤 老撾 瑙魯 文萊 ' +
  '互聯網 人工智能 操作系統 數據庫 晶體管 二極管 集成電路 筆記本電腦 臺式機 移動電話 觸摸屏 航天飛機 首席執行官 知識產權 ' +
  '艾滋病 艾滋病毒 艾滋病人 阿爾茨海默病 阿爾茨海默症 帕金森病 紅細胞 白細胞 奧巴馬 莫扎特 ' +
  '新西蘭 意大利 肯尼亞 贊比亞 盧旺達 津巴布韋 坦桑尼亞 沙特阿拉伯 克羅地亞 塞浦路斯 馬爾代夫 哥斯達黎加 埃塞俄比亞 ' +
  '尼日利亞 危地馬拉 厄瓜多爾 科特迪瓦 塞拉利昂 斯洛文尼亞 阿塞拜疆 阿拉伯聯合酋長國 莫桑比克 利比里亞 毛里求斯 博茨瓦納 ' +
  '突尼斯 索馬里 卡塔爾 巴布亞新幾內亞 哈薩克斯坦 烏茲別克斯坦 土庫曼斯坦 塔吉克斯坦').split(' '));
const taiwanWording = dict => dict.split('|').filter(entry => {
  const source = entry.slice(0, entry.indexOf(' '));
  return Array.from(source).length === 1 || mainlandWords.has(source);
}).join('|');
// One-character variants such as 爲/為 and 裏/裡. 橋樑 and 污染 are already right.
const taiwanVariants = dict => dict.split('|').filter(entry => !/^[樑污]/u.test(entry)).join('|');

// Everyday Taiwan characters (Big5 level 1) that Simplified text also uses for
// another character. They say nothing about which script a sentence is in.
const sharedCharacters = new Set('丑丰么于云仆伙余佣儿准几凶划占台吁吃后听咨咸唇坏夸尸岩岳峰帘干并床征愿扑挂斗晒朴杠杰涌游灶痴皂秘筑粽群肴腌苧范荐虫虱辟郁采里雇霉');

let pageSimplified;
let pageToTaiwan;
/** For web page text. Traditional output keeps its everyday wording. */
export function normalizePageChinese(output) {
  if (typeof output !== 'string' || !/\p{Script=Han}/u.test(output)) return output;
  pageSimplified ??= new Set(simplifiedDictionaries.at(-1).split('|').flatMap(entry => {
    const [source, ...targets] = entry.split(' ');
    return source && !targets.includes(source) && !sharedCharacters.has(source) ? [source] : [];
  }));
  for (const character of output) if (pageSimplified.has(character)) return normalizeTaiwanChinese(output);
  // The Simplified-to-Traditional stage is skipped. It guesses between
  // characters that are already right here (闡明了 to 闡明瞭, 對面店 to 對麵店).
  pageToTaiwan ??= ConverterFactory(...normalizationChain,
    [taiwanWording(taiwanDictionaries[0])], [taiwanVariants(taiwanDictionaries.at(-1))]);
  return pageToTaiwan(output);
}

const broadcastEvidence = /生配信|生放送|ライブ(?:配信)?|配信(?:者|枠|開始|終了)|視聴|チャンネル|スパチャ|リアタイ|(?:今日|明日|今夜|昨日|本日|今週|来週|次回|今回)の配信|配信を(?:見|観|始|終|休)/u;
const deliveryEvidence = /(?:メール|データ|情報|通知|ニュース|楽曲|音楽|電子書籍|更新|広告|アプリ|ソフトウェア)(?:の|を)?配信|配信(?:する|される)(?:メール|データ|情報|通知|ニュース|楽曲|音楽|電子書籍|更新|広告|アプリ)|ラジオ|ポッドキャスト/u;

function broadcastSense(source, reference) {
  if (!/配信/u.test(source) || deliveryEvidence.test(source)) return false;
  const cues = source.split(/[。！？!?\n]+/u).filter(cue => /配信/u.test(cue));
  return cues.every(cue => broadcastEvidence.test(cue)) ||
    (cues.length === 1 && broadcastEvidence.test(reference) && !deliveryEvidence.test(reference));
}

export function applyTaiwanLivestreamTerminology(source, output, reference = '') {
  if (typeof output !== 'string' || !broadcastSense(source, reference)) return output;
  return output.replace(/廣播(?!電臺|電台|節目|劇|電視)/gu, '直播');
}

let hongKongConverter;
export function normalizeHongKongChinese(value) {
  hongKongConverter ??= Converter({ from: 'cn', to: 'hk' });
  return hongKongConverter(value);
}

let cantoneseTranscriptConverter;
export function normalizeCantoneseTranscript(text) {
  if (!/\p{Script=Han}/u.test(text)) return text;
  if (!cantoneseTranscriptConverter) {
    const { normalizationChain, conversionChain: [simplified, hongKong] } = Locale.configs.s2hk;
    // 吓 is also a Cantonese particle, as in 試吓. Preserve it while
    // letting longer dictionary entries convert words where it means 嚇.
    const speechDictionaries = simplified.map(dict => dict.replace(/(^|\|)吓 嚇(?=\||$)/gu, '$1吓 吓'));
    cantoneseTranscriptConverter = ConverterFactory(...normalizationChain,
      ['恐吓 恐嚇|吓一跳 嚇一跳', ...speechDictionaries], hongKong);
  }
  return cantoneseTranscriptConverter(text);
}
