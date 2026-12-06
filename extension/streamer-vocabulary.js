// One catalogue for classic content scripts, the background module and desktop.
// Only attested spellings are listed; never generate a greeting from any name.
(() => {
  const entries = [
    { creator:'鹿乃まほろ', aliases:['こんまほ','konmaho'], standard:'こんにちは', chinese:'你好', kind:'hello' },
    { creator:'鹿乃まほろ', aliases:['おつかの','otsukano'], standard:'お疲れさまでした', chinese:'辛苦了', kind:'thanks' },
    { creator:'兎田ぺこら', aliases:['こんぺこ','konpeko'], standard:'こんにちは', chinese:'你好', kind:'hello' },
    { creator:'兎田ぺこら', aliases:['おつぺこ','otsupeko'], standard:'お疲れさまでした', chinese:'辛苦了', kind:'thanks' },
    { creator:'兎田ぺこら', aliases:['おはぺこ','ohapeko'], standard:'おはようございます', chinese:'早安', kind:'morning' },
    { creator:'兎田ぺこら', aliases:['おやすみぺこ','oyasumipeko'], standard:'おやすみなさい', chinese:'晚安', kind:'goodnight' },
    { creator:'博衣こより', aliases:['こんこよ','konkoyo'], standard:'こんにちは', chinese:'你好', kind:'hello' },
    { creator:'博衣こより', aliases:['おつこよ','otsukoyo'], standard:'お疲れさまでした', chinese:'辛苦了', kind:'thanks' }
  ].map(entry=>Object.freeze({...entry,aliases:Object.freeze(entry.aliases)}));
  const escape = value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const hiragana = value=>value.replace(/[\u30a1-\u30f6]/g,char=>String.fromCharCode(char.charCodeAt(0)-0x60));
  const katakana = value=>value.replace(/[\u3041-\u3096]/g,char=>String.fromCharCode(char.charCodeAt(0)+0x60));
  const lookup = value=>hiragana(value.normalize('NFKC')).toLowerCase();
  const decoration = '[\\s\\p{P}\\p{S}\\p{M}\\u200d\\ufe0fー〜～~]';
  const whole=new RegExp(`^(${decoration}*)([\\p{L}]+?)(${decoration}*)$`,'u');
  const aliases=new Map(entries.flatMap(entry=>entry.aliases.map(alias=>[alias,entry])));
  const rules=entries.flatMap(entry=>entry.aliases.map(alias=>({
    entry,
    // A salutation at the start of a sentence can be explained to any model
    // using standard Japanese, without changing its source caption or names.
    opening:new RegExp(`^([\\s\\p{S}\\p{M}\\u200d\\ufe0f]*)(?:${escape(alias)}|${escape(katakana(alias))})${entry.kind==='thanks'?'(?:でした)?':''}[ー〜～~]*(?=[\\s、，,.。!！…]|$)`,'iu')
  })));

  // こん + a name (こんマリ, こんすい) is a stream hello built from こんにちは and
  // こんばんは, so it is neither 晚上好 nor tied to a time of day. It counts as a
  // greeting only when the name is real: a katakana name written straight after
  // hiragana こん, or part of a name the viewer already has in a glossary. A
  // hiragana word after こん alone (こんど, こんすい as 昏睡) is not a greeting, and
  // the name must end at punctuation or a space (こんまほ学園 is a school).
  const KON_WHOLE=new RegExp(`^(${decoration}*)(こん|コン|kon)([\\p{Script=Katakana}ー]+|[\\p{Script=Hiragana}]+|[a-z]+)(${decoration}*)$`,'iu');
  const KON_OPENING=/^([\s\p{S}\p{M}\u200d\ufe0f]*)(こん|コン|kon)([\p{Script=Katakana}ー]+|[\p{Script=Hiragana}]+|[a-z]+)(?=[\s、，,.。!！…ー〜～~]|$)/iu;
  const knownNames=names=>[...entries.map(entry=>entry.creator),...(names||[])]
    .map(name=>lookup(String(name||''))).filter(name=>name.length>=2);
  function konName(prefix,name,names){
    if(name.length<2)return false;
    if(prefix==='こん'&&/^[\p{Script=Katakana}ー]+$/u.test(name)&&!/^ー/u.test(name))return true;
    const key=lookup(name);
    return key.length>=2&&knownNames(names).some(known=>known.includes(key));
  }
  function greetingTranslation(value,names=[]) {
    const text=String(value||'').trim();
    // A question or a quoted word is content about a greeting, not a greeting.
    if(/[?？「」『』“”"'#＃@＠]/u.test(text))return undefined;
    const normalized=lookup(text);
    const match=whole.exec(normalized);
    let entry=match&&aliases.get(match[2]);
    if(match&&!entry&&match[2].endsWith('でした')){
      const past=aliases.get(match[2].slice(0,-3));if(past?.kind==='thanks')entry=past;
    }
    if(entry){
      const suffix=match[3].replace(/[ー~〜]+/gu,'～');
      return match[1]+entry.chinese+(/[。.!！～]/u.test(suffix)?'':'！')+suffix;
    }
    const kon=KON_WHOLE.exec(text.normalize('NFKC'));
    if(!kon||!konName(kon[2],kon[3],names))return undefined;
    const suffix=kon[4].replace(/[ー~〜]+/gu,'～');
    return kon[1]+'你好'+(/[。.!！～]/u.test(suffix)?'':'！')+suffix;
  }
  function normalizeGreetingSource(value,names=[]) {
    const text=String(value||'');
    for(const {entry,opening} of rules){
      if(opening.test(text))return text.replace(opening,(_match,leading)=>leading+entry.standard);
    }
    const kon=KON_OPENING.exec(text);
    if(kon&&konName(kon[2],kon[3],names))return kon[1]+'こんにちは'+text.slice(kon[0].length);
    return text;
  }
  globalThis.VocaLumeStreamerVocabulary=Object.freeze({
    entries:Object.freeze(entries),
    creatorNames:Object.freeze([...new Set(entries.map(entry=>entry.creator))]),
    greetingTranslation,normalizeGreetingSource,
    isStandaloneGreeting:text=>greetingTranslation(text)!==undefined
  });
})();
