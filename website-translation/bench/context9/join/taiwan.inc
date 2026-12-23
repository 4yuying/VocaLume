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

