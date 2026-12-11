// Proper nouns for the stream being captioned, from the YouTube video title,
// channel name and description: the streamer, collab partners, their group
// and the game. Translation keeps them as written (千石ユノ is not "a thousand
// stones"), and the desktop App uses them to repair names speech recognition
// misheard. The list is short so prompts stay fast.
const MAX_NAMES=15,MIN_LENGTH=2,MAX_LENGTH=12,MAX_TITLE_LENGTH=20;
const MAX_TITLE=300,MAX_CHANNEL=120,MAX_DESCRIPTION=4000;
// Where a term was found, and how strongly that suggests a proper noun.
const WEIGHT={channel:6,title:4,titleWork:4,mention:3,descriptionTag:2,descriptionBracket:2,descriptionWork:2};
const JAPANESE=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const SEPARATORS=/[\s/／|｜・,，、:：!！?？~〜～()（）「」『』【】[\]［］<>＜＞+＋×✕&＆@＠#＃♪☆★◆◇■□●○▶▷→]+/u;
// Genres, tags and description boilerplate that sit beside names.
const TAGS=new Set(['雑談','歌枠','初見','実況','配信','告知','朝活','夜活','耐久','切り抜き','切り抜','コラボ','ゲーム','ホラー','マイクラ',
 'マインクラフト','新衣装','お披露目','記念','生放送','ライブ','作業','料理','凸待ち','企画','定期','縦型','アーカイブ','同時視聴','ネタバレ',
 'ネタバレ注意','参加型','英語','日本語','歌','雑','ゲーム実況','初配信','重大告知','誕生日','記念配信','睡眠','作業用','新人','新人VTuber',
 'チャンネル','公式','見どころ','最終回','後編','前編','中編','完全初見','ラジオ','ゲリラ','ショート','まったり','お知らせ','オフコラボ',
 'チャンネル登録','チャンネル登録お願いします','メンバーシップ','メンバー限定','メンバー','概要','概要欄','注意事項','注意','ルール','お願い',
 'ハッシュタグ','配信タグ','ファンアート','ファンネーム','ファンマーク','切り抜き動画','スーパーチャット','スパチャ','コメント','高評価',
 'よろしくお願いします','おしらせ','出演','ゲスト','参加者','主催','協力','提供','使用素材','素材','楽曲','音楽','イラスト','動画','サムネ',
 'ツイッター','オリジナル曲','グッズ','ボイス','ボイス販売','ご視聴ありがとうございました','ありがとうございました','今日','本日','今回']);
const CHANNEL_SUFFIX=/(?:\s*(?:Ch\.?|ch\.?|Channel|チャンネル|ちゃんねる|official|公式))+\s*$/iu;
const URL=/https?:\/\/\S+|www\.\S+|\S+\.(?:com|jp|net|tv|be|gg|me)\/\S*/giu;
// A line that names people: an @handle or a collab label (コラボ相手：…, 出演：…).
const MENTION_LINE=/@[\w.-]{3,30}|(?:コラボ|出演|ゲスト|メンバー|参加者|一緒に|w\/)[^\n]{0,4}[:：]/iu;

// Genre words a hashtag or bracket appends to a name (#ホロライブ3Dコラボ).
const GENRE_SUFFIX=/(?:3D|新衣装|)(?:コラボ|配信|実況|歌枠|雑談|切り抜き|記念|生放送)$/u;
// hiragana: allow names written only in hiragana (さくらみこ), on lines that list people.
function tokens(text,maxLength=MAX_LENGTH,hiragana=false){
 return String(text||'').normalize('NFKC').split(SEPARATORS)
  .map(token=>token.replace(/^[-_.・ー]+|[-_.・]+$/gu,''))
  .map(token=>{const trimmed=token.replace(GENRE_SUFFIX,'');return trimmed.length>=MIN_LENGTH?trimmed:token;})
  .filter(token=>token.length>=MIN_LENGTH&&token.length<=maxLength&&JAPANESE.test(token)&&!TAGS.has(token)&&!/^\d/u.test(token)&&
   (hiragana||!/^[\p{Script=Hiragana}ー]+$/u.test(token)));
}
const marked=text=>[...String(text).matchAll(/【([^】]{1,60})】|\[([^\]]{1,60})\]|[#＃]([^\s#＃]{1,30})/gu)].map(match=>match[1]||match[2]||match[3]);
// Game and work titles are quoted 『like this』.
const works=text=>[...String(text).matchAll(/『([^』]{2,40})』/gu)].map(match=>match[1]);

/** Proper nouns from a stream's title, channel name and description, most likely first. */
export function streamNames(title,channel,description=''){
 const scores=new Map();
 const add=(list,weight)=>{for(const token of list)scores.set(token,(scores.get(token)||0)+weight);};
 add(tokens(String(channel||'').slice(0,MAX_CHANNEL).replace(CHANNEL_SUFFIX,'')),WEIGHT.channel);
 const head=String(title||'').slice(0,MAX_TITLE);
 for(const part of marked(head))add(tokens(part),WEIGHT.title);
 for(const work of works(head))add(tokens(work,MAX_TITLE_LENGTH),WEIGHT.titleWork);
 const body=String(description||'').slice(0,MAX_DESCRIPTION).replace(URL,' ');
 for(const line of body.split(/\r?\n/u)){
  // Drop the label (コラボ相手：) and handles; what is left names people.
  if(MENTION_LINE.test(line))add(tokens(line.replace(/^[^:：]{0,10}[:：]/u,' ').replace(/@[\w.-]+/gu,' '),MAX_LENGTH,true),WEIGHT.mention);
  for(const part of marked(line))add(tokens(part),line.includes('#')||line.includes('＃')?WEIGHT.descriptionTag:WEIGHT.descriptionBracket);
  for(const work of works(line))add(tokens(work,MAX_TITLE_LENGTH),WEIGHT.descriptionWork);
 }
 return [...scores].sort((a,b)=>b[1]-a[1]||b[0].length-a[0].length).slice(0,MAX_NAMES).map(([name])=>name);
}
/** Glossary entries that keep each name as written (Japanese names stay in kanji/kana in Chinese). */
export function streamGlossary(title,channel,direction,description=''){
 if(direction!=='ja-zh')return [];
 return streamNames(title,channel,description).map(name=>({source:name,target:name}));
}
