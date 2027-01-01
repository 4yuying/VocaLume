// Shared helpers for VocaLume reading tools: page, novel, subtitle, manga and PDF translation.
// Classic script so content scripts, extension pages and Node tests can all load it.
(root => {
  if (root.VocaLumeReaderText) return;

  const SUPPORTED = new Set(['ja', 'en', 'zh', 'ko', 'es', 'fr', 'de', 'pt', 'it', 'ru', 'th', 'vi', 'id', 'ar']);
  const LATIN_PAGE_LANGUAGES = new Set(['en', 'es', 'fr', 'de', 'pt', 'it', 'vi', 'id']);
  // Shared punctuation such as ・ in a Chinese name is not evidence of Japanese.
  const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
  const HAN = /[㐀-䶿一-鿿豈-﫿]/gu;
  const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/gu;
  const THAI = /[฀-๿]/gu;
  const ARABIC = /[؀-ۿݐ-ݿ]/gu;
  const CYRILLIC = /[Ѐ-ӿ]/gu;
  const LATIN = /[A-Za-zÀ-ɏ]/gu;
  const count = (text, pattern) => (text.match(pattern) || []).length;

  /** Base language of a page's `lang` attribute, if it is one VocaLume translates. */
  function pageLanguage(lang) {
    const base = String(lang || '').toLowerCase().split(/[-_]/u)[0];
    return SUPPORTED.has(base) ? base : '';
  }

  /**
   * The language of one block of text, or '' when it has nothing worth translating.
   * Script decides first; the page's own `lang` only separates Latin languages and
   * kanji-only Japanese from Chinese.
   */
  function detectLanguage(text, lang = '') {
    const value = String(text || '');
    const page = pageLanguage(lang);
    const kana = count(value, KANA), han = count(value, HAN), hangul = count(value, HANGUL);
    const thai = count(value, THAI), arabic = count(value, ARABIC), cyrillic = count(value, CYRILLIC);
    const latin = count(value, LATIN);
    const letters = kana + han + hangul + thai + arabic + cyrillic + latin;
    if (!letters) return '';
    if (hangul >= Math.max(1, letters * 0.3)) return 'ko';
    if (kana && kana + han >= letters * 0.3) return 'ja';
    if (han >= letters * 0.3) return page === 'ja' ? 'ja' : 'zh';
    if (thai >= letters * 0.3) return 'th';
    if (arabic >= letters * 0.3) return 'ar';
    if (cyrillic >= letters * 0.3) return 'ru';
    if (latin >= letters * 0.3) return LATIN_PAGE_LANGUAGES.has(page) ? page : 'en';
    return '';
  }

  /** Translation direction for a block, or '' when it is already in the target language. */
  function directionFor(text, target, lang = '') {
    const source = detectLanguage(text, lang);
    if (!source || !SUPPORTED.has(target) || source === target) return '';
    return `${source}-${target}`;
  }

  /** Text worth sending: some letters, not just numbers, symbols, a timestamp or a URL. */
  function isTranslatable(text) {
    const value = String(text || '').replace(/\s+/gu, ' ').trim();
    if (value.length < 2 && !/[㐀-鿿぀-ヿ가-힯]/u.test(value)) return false;
    if (/^(?:https?:\/\/|www\.)\S+$/iu.test(value)) return false;
    if (/^[\d\s.,:;/%+\-–—()#@&*'"!?[\]|·•…]+$/u.test(value)) return false;
    return Boolean(detectLanguage(value));
  }

  const SKIP_TAGS = new Set(['RT', 'RP', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'MATH', 'CODE', 'PRE', 'KBD', 'SAMP', 'TEXTAREA', 'INPUT', 'SELECT', 'BUTTON', 'IFRAME', 'CANVAS', 'VIDEO', 'AUDIO']);

  /** Visible text of an element, reading ruby base text only (furigana in <rt> is dropped). */
  function elementText(element, preserveLines = false) {
    const denied = '[translate="no" i],.notranslate,[hidden],[inert],[aria-hidden="true" i],[contenteditable]:not([contenteditable="false" i]),form,dialog,[role="textbox" i],[role="dialog" i],input,textarea,select,[autocomplete],[data-private],[data-personal],[data-sensitive],[data-secret],[data-nosnippet],[data-no-translate]';
    if (element?.ownerDocument?.designMode === 'on' || element?.isContentEditable || element?.closest?.(denied)) return '';
    let out = '';
    const walk = node => {
      if (node.nodeType === 3) { out += preserveLines ? node.nodeValue : node.nodeValue.replace(/[\r\n\t]+/gu, ' '); return; }
      if (node.nodeType !== 1) return;
      if (SKIP_TAGS.has(node.tagName) || node.isContentEditable || node.matches?.(denied)) return;
      if (node.hasAttribute?.('data-vlr') || node.hasAttribute?.('hidden') ||
        node.matches?.('[translate="no"],.notranslate,[aria-hidden="true"],[contenteditable]:not([contenteditable="false"]),.jtl-social-translation,.jtl-social-controls')) return;
      if (node.tagName === 'BR') { out += '\n'; return; }
      for (const child of node.childNodes) walk(child);
    };
    walk(element);
    return out.replace(/[ \t ]+/gu, ' ').replace(/ *\n */gu, '\n').trim();
  }

  /**
   * Reads a translation whose links and emphasis were sent as <i1>…</i1>. Returns the text
   * around the tags (`gaps`, one more than there are tags) and the tags in translated order,
   * or null unless every tag came back exactly once and none is nested.
   */
  function parseTagged(text, count) {
    const gaps = [''], tags = [];
    let open = 0;
    for (const token of String(text).split(/(<\s*\/?\s*i\d+\s*>)/iu)) {
      const match = /^<\s*(\/?)\s*i(\d+)\s*>$/iu.exec(token);
      if (!match) { if (open) tags[tags.length - 1].text += token; else gaps[gaps.length - 1] += token; continue; }
      const id = Number(match[2]);
      if (match[1]) {
        if (open !== id) return null;
        // Zero means no span is open. A stray closing zero is already stripped
        // from the text, but must not shift the remaining gaps past the last slot.
        if (open) gaps.push('');
        open = 0;
        continue;
      }
      if (open || id < 1 || id > count || tags.some(tag => tag.id === id)) return null;
      open = id; tags.push({id, text: ''});
    }
    return open || tags.length !== count ? null : {gaps, tags};
  }
  const stripTags = text => String(text).replace(/<\s*\/?\s*i\d+\s*>/giu, '');

  /** Splits long text at sentence ends so each request stays under the background limit. */
  function splitLongText(text, limit = 1200) {
    if (text.length <= limit) return [text];
    const parts = [];
    let rest = text;
    while (rest.length > limit) {
      const window = rest.slice(0, limit);
      let cut = Math.max(window.lastIndexOf('\n'), ...['。', '！', '？', '. ', '! ', '? ', '」', '』'].map(mark => {
        const index = window.lastIndexOf(mark);
        return index < 0 ? -1 : index + mark.trimEnd().length;
      }));
      if (cut < limit * 0.4) cut = limit;
      parts.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    if (rest.trim()) parts.push(rest);
    return parts.filter(part => part.trim());
  }

  // Keep sentence boundaries ahead of the general 240-character chat splitter.
  // In particular, an HTML source line wrap and a decimal point are not stops.
  // Local research scope: only a previous, fully visible, unedited sibling.
  // Preserve a full short paragraph. Never crop the end of a long sentence.
  const breakers = new Map();
  function previousExcerpt(text, direction) {
    const ja = direction === 'ja-zh';
    if ((!ja && direction !== 'en-zh') || typeof text !== 'string' ||
        text.length > 640 || /[\p{C}\p{N}@<>:/\\#=]|(?:https?|www\.|password|passcode|token|[A-Za-z0-9-]+\.[a-z]{2,}\b|電話番号|暗証|住所|パスワード)/iu.test(text)) return '';
    const valid = ja
      ? value => value.length >= 6 && value.length <= 56 && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value) &&
          /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ー、。！？・ ]+[。！？]$/u.test(value)
      : value => /^[A-Z][a-zA-Z ',!?().&’–—-]{5,110}[.!?]$/u.test(value) && !/(?:\b(?:Dr|Mr|Mrs|Prof|Ms|St|etc)|\b[A-Za-z])\.$/iu.test(value);
    if (text.length <= (ja ? 56 : 80)) return valid(text) ? text : '';
    if (!Intl.Segmenter) return '';
    const locale = ja ? 'ja' : 'en';
    if (!breakers.has(locale)) breakers.set(locale, new Intl.Segmenter(locale, {granularity: 'sentence'}));
    const last = breakers.get(locale).segment(text).containing(text.length - 1);
    if (!last) return '';
    if (last.index === 0) return valid(text) ? text : '';
    const before = text.slice(0, last.index).trimEnd();
    if (ja ? !/[。！？]$/u.test(before) : (!/[.!?]$/u.test(before) || /(?:\b(?:Dr|Mr|Mrs|Prof|Ms|St|etc)|\b[A-Za-z])\.$/iu.test(before))) return '';
    const tail = last.segment.trim();
    return valid(tail) ? tail : '';
  }
  // A following paragraph may refer directly to an object in the last
  // sentence. Do not use a previous sentence to reinterpret chronology.
  function refersBack(text) {
    return /^(?:この|その|これら?(?:が|を|は|も)|それら?(?:が|を|は|も))/u.test(text) &&
      !/(?:まで|以来|以降|以前|前後|この間|その間|その後|そのあと|これまで|それから|その前|この前|その時|そのとき|直後|直前|さん|ちゃん|くん|さま|様|氏|君|[「」『』@<>])/u.test(text);
  }


  // Only a boolean leaves this function. The evidence is re-read at paint time,
  // from the same visible section. Never attach a person, a node or its text to a message.
  const firstPerson = /(?:私|わたし|わたくし|僕|ぼく|あたし|俺|おれ|我々|われわれ|自分|うちの|我が|当社|当店|弊社|皆さん|あなた|君|こちら|[「」『』“”"!?！？])/u;
  const reportedActor = /(?:[一-龥]{1,6}(?:員|士|長|者|師|手|生|民|部|隊|班|局|係|会|組合|協会|委員会)|たち|一行|職人|子ども|子供|彼女|彼|チーム|グループ|スタッフ|ボランティア|メンバー)(?:ら|たち)?(?:が|は|も|により|によって)/u;
  function reportedAction(owner, blocks, run) {
    if (!run || !articleAllowed(owner)) return false;
    const current = readableParagraph(owner, blocks, run, 'ja-zh');
    // Preserve narrative voice in first-person accounts, dialogue and requests.
    if (!current || firstPerson.test(current) ||
        !/(?:した|った|いた|れた|せた|んだ|なかった|決めた|べた|めた|えた|けた|ねた|ったという)。$/u.test(current) ||
        /(?:気がし|と思|考え|感じ|嬉し|ほしい|欲しい|お願い|気持ち|たかった|たいと|もら|くれ|いただ|下さ|ください|らしい|かもしれ|そうです|でした|ました)/u.test(current)) return false;
    let actor = false;
    let node = owner;
    for (let count = 0; count < 8; count++) {
      const prior = precedingParagraph(node);
      if (!prior) break;
      const text = readableParagraph(prior, blocks, run, 'ja-zh');
      if (!text || firstPerson.test(text)) return false;
      if (reportedActor.test(text)) actor = true;
      node = prior;
    }
    // A cut-off section, an intervening node or an unobserved paragraph
    // may contain a speaker change. Leave the generated text alone.
    let heading = node.previousSibling;
    while (heading?.nodeType === 3 && !heading.nodeValue.trim()) heading = heading.previousSibling;
    return actor && heading?.nodeType === 1 && heading.matches('h1,h2,h3') &&
      heading.firstChild?.nodeType === 3 &&
      ![...heading.childNodes].slice(1).some(n => n.nodeType !== 1 || !n.matches('span.vlr-tr[data-vlr]')) &&
      heading.checkVisibility?.({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}) === true &&
      !firstPerson.test(heading.firstChild.nodeValue);
  }

  function omitAddedSpeaker(value, source, report) {
    // Chinese supports the same unexpressed subject as Japanese. Do not
    // guess gender or number. Keep objects, possessives and explicit speakers.
    if (!report || firstPerson.test(source) || (source.match(/。/gu) || []).length !== 1 ||
        (value.match(/我/gu) || []).length !== 1 || /[「」『』“”"!?！？]/u.test(value)) return value;
    return value.replace(/(^|[，。；])我(?=(?:也|曾|還|又|就|便|才|再|只|已|沒有|並未|先|隨後|於是|接著|決定|開始|試著|嘗試|把|將|用|去|回到|前往|走|來到|進入|沿著|根據|依[據靠照]|參考|詢問|問|檢查|查看|確認|調查|發現|進行|比較|記錄|逐[一個]|往返|選擇|安排|改用|準備|製作|找[出到]|請|向|在|從|到|等[到待]|完成|讓|要求|最後|繼續|寄|收到|打開|關閉|取出|搬[出到運]|拿[起出著]|派|送[到往出]|告訴|試用|看[到見]|重新|更換|測量|調整))/u, '$1');
  }


  // Align only a single declarative sentence. A second clause with a different
  // time or agent can make a local correction misleading. No edits to quotations.
  function englishProse(value, source) {
    if (source.length > 420 || !/^[A-Za-z][^.!?;:\n]*[.]$/u.test(source) ||
        !/^[^。？！；：\n]+。$/u.test(value) || /[「」『』“”"'‘’<>@#]/u.test(source + value)) return value;
    const one = re => (value.match(re) || []).length === 1;

    // Habitual used to + bare infinitive. Exclude passive purpose, adaptation,
    // reduced relatives, negative/questions and an already expressed past.
    const past = /^(?:I|we|you|he|she|it|they|people|visitors|workers|residents|students|children|families|customers|volunteers|(?:the|my|our|their|his|her|this|these|those|local|many|some) (?:[a-z]+ ){0,3}(?:teachers?|visitors?|residents?|customers?|students?|volunteers?|children|parents?|families|members?|people|workers?|passengers?|passersby|owners?|drivers?|shops?|stations?|post offices?|offices?|schools?|museums?|libraries|library|markets?|teams?|staff|clubs?|family|company|factory|council|department|hotels?|theat(?:re|er)s?|towns?|villages?)) used to (?:be|have|do|go|make|come|run|meet|start|end|open|close|work|play|live|collect|pay|use|stop|put|travel|leave|keep|sell|buy|bring|take|walk|get|offer|carry|deliver|return|move|receive|share|hold|visit|call|give|provide|wait|send|serve|spend|eat|drink|stay|drive|need|allow|grow|require|rely|build|practice|practise|watch|read|wear|host|place|write|teach|ride|own|look|attend|store)\b/iu;
    if (past.test(source) && !/\b(?:am|is|are|was|were|be|been|being|get|gets|got|getting|not|never|once|now|currently|still|today|which|that|who|but|whereas|although|while)\b|,/iu.test(source.replace(/used to (?:be|get)\b/iu,'used to')) &&
        !/(?:以前|從前|之前|過去|曾|一度|當時|原本|原先|早先|早年|當年|以往|往常|向來|一直|那時|起初|習慣|用來|用於|被用|用途|現在|目前|如今|不再|將會|那年|當初|從來|先前|原來|從那|昔日|往日|往昔)/u.test(value)) {
      value = '以前，' + value;
    }
    // Mark temporal proximity only if the prepositional phrase can be located
    // unambiguously and the translation already has the correct direction.
    if (/\b(?:just|shortly|immediately) before (?:the|an?|we|they|she|he|it|I)\b/iu.test(source) &&
        /在[^，。前後]{0,12}(?:開始|開演|入場|進場|出發|抵達|出現|到達|到來|到場|上場|進來|回來|回家|結束|關閉|開放|啟程|動工|開始營業|離開|起飛|到期|發生|開門|關門|上班|下班|上課|下課|睡覺|出門|日出|日落|天亮|天黑|清晨|中午|午夜)(?:之)?前/u.test(value) &&
        !/\b(?:after|until|ago|earlier|within|only|never|not|no|minutes?|hours?|days?|years?)\b|,/iu.test(source) &&
        !/(?:不久|馬上|隨即|立刻|即將|緊接|就在|正要|正值|前夕|剛|才|快要|臨近|稍|早些|不會|沒有|將近)/u.test(value) &&
        one(/在/gu) && one(/前/gu)) {
      value = value.replace(/在([^，。前後]{2,16}(?:之)?前)(?=[，。]|就|便|會|先|[開關抵離停結回取送出完做把將到來入])/u, '就在$1');
    }
    // Physical delivery versus land.
    if (/\bparcels?\b/iu.test(source) &&
        /\b(?:sign(?:s|ing|ed)? for|mail(?:ed|ing)?|postal|delivery|postage|packages?|couriers?|postman|recipient|shipp(?:ing|ed))\b/iu.test(source) &&
        !/\b(?:land|property|plot|real estate|deed|acres?|fields?|site|estate|farm)\b/iu.test(source) && one(/地塊/gu)) {
      value = value.replace('地塊', '包裹');
    }
    if (/\b(?:twice|three times|four times) as (?:many|much|long)\b/iu.test(source) &&
        !/\b(?:ratio|multiple|factor|mathematics|maths)\b/iu.test(source)) {
      value = value.replace(/([兩二三四234]倍)數的(?=[\p{Script=Han}])/u, '$1的');
    }
    return value;
  }

  // An isolated age condition should not inherit another paragraph's subject.
  // Parse a single explicit predicate. No attempt to infer a number or a boundary.
  function ageCondition(source, direction) {
    if (/[?？'"「」『』“”‘’<>–~～]|\d[-/.:]\d/u.test(source)) return;
    const numeral = text => {
      if (/^[1-9][0-9]?$/u.test(text)) return Number(text);
      if (/^(?:[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])$/u.test(text)) {
        const n = v => '〇一二三四五六七八九'.indexOf(v);
        if (!text.includes('十')) return n(text);
        const [a,b] = text.split('十');
        return (a ? n(a) : 1) * 10 + (b ? n(b) : 0);
      }
      const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
      const tens = ['twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
      const [a,b] = text.toLowerCase().split('-');
      if (!b && small.includes(a)) return small.indexOf(a);
      if (tens.includes(a) && (!b || (small.indexOf(b) > 0 && small.indexOf(b) < 10))) return (tens.indexOf(a)+2)*10+(b?small.indexOf(b):0);
    };
    let number, relation;
    if (direction === 'en-zh') {
      if (/\b(?:not|no|never|neither|except|between|through|from|or|nor|until|almost|about|nearly|around|than half|per cent|percent|months?|days?|weeks?|tickets?|dollars?|pounds?|miles?|hours?|minutes?)\b|[$%]/iu.test(source)) return;
      const m = /\b(?:people|anyone|everyone|person|somebody|adults?|kids?|children|child|visitors?|residents?|passengers?|students?|members?|applicants?|participants?|travell?ers?|guests?|drivers?|workers?|pupils?|customers?|riders?|seniors?|readers?) (?:who (?:is|are) )?(?:aged? )?(over|under|older than|younger than|at least|at most) (?:the age of )?([a-z]+(?:-[a-z]+)?|\d{1,2})(?: years? old)?(?=[., ]|$)/iu.exec(source);
      if (!m || !/^(?:[.,]| (?:must|may|can|shall|will|would|should|need|are|is|were|was|have|has|to|with|without|get|receive|pay|ride|qualif\w*)\b)/iu.test(source.slice(m.index+m[0].length))) return;
      relation = ({over:'gt',under:'lt','older than':'gt','younger than':'lt','at least':'ge','at most':'le'})[m[1].toLowerCase()];
      number = numeral(m[2]);
    } else if (direction === 'ja-zh') {
      if (/(?:ではな|未満でな|以外|を除|ぐらい|くらい|およそ|から|まで|または|もしくは|以上[、と]|以下[、と])/u.test(source)) return;
      const m = /(?<![0-9一二三四五六七八九十百])([1-9][0-9]?|[一二三四五六七八九十]{1,3})(?:歳|才)(未満|以上|以下|を超え)/u.exec(source);
      if (!m || (source.match(/[歳才]/gu)||[]).length!==1) return;
      relation = ({未満:'lt',以上:'ge',以下:'le',を超え:'gt'})[m[2]];
      number = numeral(m[1]);
    }
    if (relation && number > 0 && number < 100) return {relation,number,numeral};
  }

  function preserveAge(value, source, direction) {
    if (!value.includes('歲') || (value.match(/歲/gu)||[]).length!==1 ||
        /(?:並非|不是|不滿足|不超過|不得|而非|年滿|以外|除外|至少|至多|以下者除外|不超出|不低於|不高於|不及|未達|大約|大概)/u.test(value)) return value;
    const expected = ageCondition(source, direction);
    if (!expected) return value;
    return value.replace(/(^|[，、。或限指為凡是])(?:(未滿|不滿|超過|小於|大於) *)?((?:[1-9][0-9]?|[一二三四五六七八九十]{1,3}) *歲)(以上|以下|以下者|以內|以後)?(?=(?:[的者，。]|人|旅客|民眾|學生|兒童|居民|會員|遊客|乘客|才|即可|就|可|能|必|得|須|應|需|請|均|都|適用))/u, (all,lead,left,age,right) => {
      if (!!left === !!right || expected.numeral(age.slice(0,-1).trim()) !== expected.number) return all;
      const actual = ({未滿:'lt',不滿:'lt',小於:'lt',大於:'gt',超過:'gt',以上:'ge',以下:'le'})[left || right];
      if (!actual || actual === expected.relation) return all;
      return lead + ({lt:'未滿 ' + age,gt:'超過 ' + age,ge:age + '以上',le:age + '以下'})[expected.relation].replace(/ (?=[一二三四五六七八九十])/gu,'');
    });
  }

  // The Taiwan dictionary also sees technical uses of "set". Disambiguate only
  // an explicitly physical object. Leave its price, time and settings unchanged.
  function physicalTerms(value, source, direction) {
    if (!/(?:設定|對映|資料夾|佔地|店主|屋主|製作|開發|製備)/u.test(value) ||
        /(?:価格|料金|日付|上限|定員|時間帯|時間を設定|設定|予約|プログラム|端末|アプリ|ネット|制度|システム|環境|接続|ソフト|\b(?:set(?:ting)?s?|configur\w*|capacity|prices?|times?|costs?|schedule|rules?|standards?|budgets?|limits?|accounts?|parameters?|system|new hours|targets?|dates?|requirements?|website|software|online|digital|app|devices?|virtual)\b)/iu.test(source)) return value;
    if ((direction === 'ja-zh' && /(?:設(?:け|置|立)|整備|新設|開設)/u.test(source)) ||
        (direction === 'en-zh' && /\b(?:space|room|instal{1,2}(?:led|lation|ling)?|provide|add|open|build|erect|establish|place|put|create)\b/iu.test(source))) {
      value = value.replace(/設定(?=(?:了|一[座個間條處]|新[的增]?|第[一二三四五六七八九十0-9]+[座個間處條家臺張所]?|公用|臨時|專用|公共|免費|大型|小型){0,3}(?:腳踏車|自行車|單車|汽車|機車)?(?:櫃檯|站點|車站|站牌|停車場|停放[處場區]|公園|廁所|圖書館|博物館|醫院|診所|座椅|休息[區站]|路標|指示牌|告示牌|標誌|看臺|帳篷|收費站|窗口|圍欄|長椅|電梯|入口|出口|通道|售票[處亭窗]|辦公室|服務[站臺台處]|飲水機|閱讀[室區])(?=[。，、；或及和與等]|的(?:空間|地點|場所|場地|用地|位置)(?:[。，、；]|$)|$))/gu, '設置');
    }
    if (direction === 'en-zh' && /\bdevelop(?:ed|s|ing)? (?:their |his |her |our |my |the |a |own |colour |color |camera |photographic ){0,3}film\b/iu.test(source) &&
        !/\b(?:studios?|movies?|cinema|scripts?|produc(?:er|tion)|directors?|feature|festival|documentary|film industry|story|project|video|chemical|coatings?)\b/iu.test(source) &&
        (value.match(/底片/gu)||[]).length===1) {
      value = value.replace(/(?:製作|製備|開發)(了)?底片/u, '沖洗$1底片');
    }
    return value;
  }


  // Repair an explicit multiplier only when the same multiplier is present
  // exactly once on both sides. Never estimate numbers or reverse the operands.
  function proseStructure(value, source, direction) {
    if (source.length>420 || /[!?:;“”"'‘’\n！？「」『』；：]/u.test(source + value) ||
        (value.match(/。/gu) || []).length!==1) return value;
    if (direction === 'en-zh' && /^[A-Za-z][^.]*\.$/u.test(source)) {
      const multiplier = /\b(twice|three times|four times) as long as\b/iu.exec(source);
      if (multiplier && /\b(?:takes?|took|taken|taking)\b/iu.test(source) &&
          !/\b(?:at (?:most|least)|only|almost|about|roughly|not|never|half|nearly|more|less|no|over|under|approximately)\b/iu.test(source) &&
          (source.match(/\b(?:twice|times)\b/giu)||[]).length===1 &&
          (value.match(/倍/gu)||[]).length===1) {
        const n = {'twice':'兩二2','three times':'三3','four times':'四4'}[multiplier[1].toLowerCase()];
        value = value.replace(/花(了)?比([\p{Script=Han}]{1,8}?)(?:更?久|更?長)?的?([兩二三四234])倍的?時間/u,
          (s,aspect,baseline,num) => n.includes(num) && !/[比花倍長久的多少大約近不]/u.test(baseline)
            ? '花'+(aspect||'')+baseline+num+'倍的時間' : s);
      }
    }
    // Limit edits to duplicated grammatical markers. Intentional repetition
    // and quoted speech are excluded in the caller.
    if (!/(?:\bagain\b.*\bagain\b|\bstill\b.*\bstill\b|(?:まだ|すでに|また|もう一度).*(?:まだ|すでに|また|もう一度))/iu.test(source)) {
      value = value.replace(/(?:已經已|已已經)(?=開始|決定|宣布|完成|恢復|離開|離去|結束|送達|停止|到達)/gu,'已經')
        .replace(/(?:仍然還是|仍然還|依然還)(?=在|是|有|沒|需要|得|不|要|能|可以|會|繼續|無法|保留|維持)/gu,'仍然')
        .replace(/必須(?:要|得)(?=由|在|等|先|將|把|出示|提供|提交|確認|填寫|攜帶|取得|遵守|支付|繳交|歸還|簽|完成)/gu,'必須');
    }
    return value;
  }

  // A plain paragraph may contain a visible URL. Undo edits only inside
  // addresses already present in both source and draft, in draft order.
  // No link is taken from the source or from the page's link attributes.
  function polishLinkedProse(value, source, direction, report = false) {
    const result = fluentProse(value, source, direction, report);
    if (result === value || !/\b(?:https?:\/\/|www\.)/iu.test(value)) return result;
    const link = /\b(?:https?:\/\/|www\.)[^\s<>"'“”‘’「」『』，。；！？、）)]+/giu;
    const key = text => text.replace(/[.!?,;:]$/u, '');
    const seen = new Set((source.match(link) || []).map(key));
    const before = value.match(link) || [];
    let index = 0;
    const kept = result.replace(link, current => {
      const original = before[index++];
      return original && seen.has(key(original)) ? original : current;
    });
    return index === before.length ? kept : value;
  }

  // The model may round a scheduled time to the hour. Restore only
  // explicit minutes for one unambiguous, matching clock. Never change
  // the hour, infer a time of day, or choose between multiple readings.
  function preserveMinutes(value, source, direction) {
    if (!/[點時]/u.test(value) || !/(?:半|刻|時|[:：]|\bpast\b)/iu.test(source)) return value;
    const han = ['','一','二','三','四','五','六','七','八','九','十','十一','十二'];
    const hours = ['','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
    const number = s => /^\d+$/u.test(s) ? Number(s) : Math.max(han.indexOf(s.replace('兩','二')), hours.indexOf(s.toLowerCase()));
    const s = source.normalize('NFKC');
    // Only one clause. Relative offsets can name the same hour for
    // a different event (e.g. check-in instead of departure).
    if (/[,，;；!?！？、]|[.。]\s*\S/u.test(s.replace(/\b([ap])\.m\./giu,'$1m'))) return value;
    let hour, minute, period;
    if (direction === 'en-zh') {
      const m = /\b(?:(half|quarter) past (one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)|(?:at|by) (0?[1-9]|1[012]):(15|30|45)(?=\s*(?:[ap]\.?m\b|in the (?:morning|afternoon|evening)\b|at night\b)))\b/iu.exec(s);
      if (!m || /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|noon|midnight|half|quarter|min(?:ute)?s?|h(?:ou)?rs?|earlier|later|before|after|ahead|until|since|or|and|but|not|about|around|almost|approx\w*)\b/iu.test(s.replace(m[0],''))) return value;
      hour = number(m[2] || m[3]);
      minute = m[1] ? (/half/iu.test(m[1]) ? 30 : 15) : Number(m[4]);
      const tail = s.slice(m.index + m[0].length).trim();
      period = /^(?:p\.?m|in the (?:afternoon|evening)|at night|tonight)\b/iu.test(tail) ? 'pm'
        : /^(?:a\.?m|in the morning|this morning)\b/iu.test(tail) ? 'am' : '';
    } else {
      const m = /([0-9一二三四五六七八九十]{1,3})時(半|15分|30分|45分)(?=$|[。、！？!?\sにをのはでが]|から|まで)/u.exec(s);
      if (!m || /[0-9一二三四五六七八九十時分半頃約〜~]|前後|正午|深夜|以外|以前|以降|遅れ|早め/u.test(s.replace(m[0],''))) return value;
      hour = number(m[1]);
      minute = m[2] === '半' ? 30 : Number(m[2].slice(0,-1));
      period = /午後|夕方|夜/u.test(s) ? 'pm' : /午前|朝/u.test(s) ? 'am' : '';
    }
    if (hour < 1 || hour > 12 || /\b(?:odds|ratio|score|clip|footage|playback|timestamp|recording|video|times? zones?)\b/iu.test(s)) return value;
    const match = /(凌晨|清晨|早上|上午|下午|傍晚|晚上|晚間)\s*([0-9一二兩三四五六七八九十]{1,3})\s*([時點])(?:鐘(?=$|[。，、！？!?,.]))?(?!\s*[鐘半刻多餘前後左右許整幾上下分秒數心子零〇一二兩三四五六七八九十廿卅卌壹貳參肆伍陸柒捌玖拾0-9０-９])/u.exec(value);
    // A title can itself be a clock reading. A separate event in the
    // same sentence cannot supply missing minutes for a verbatim title.
    if (match) {
      // Sometimes the minute follows 過 without 分. Only a standalone
      // number counts here, not the quantity in the following phrase.
      if (/^\s*[過过]\s*[一二兩三四五六七八九十廿卅〇零]{1,3}\s*(?:$|[。，、！？!?,.])/u.test(value.slice(match.index + match[0].length))) return value;
      const literal = text => ["''", '‘’', '《》', '〈〉'].some(([a,b]) => text.includes(a + match[0] + b));
      if (literal(source) && literal(value)) return value;
      // Minutes from the surrounding event do not belong to a longer,
      // verbatim title either. Each side must have its own single intact pair.
      if (source.includes(match[0]) && /['‘《〈]/u.test(value)) {
        const title = /^([^'‘’《》〈〉]*)('\p{Script=Han}+'|‘\p{Script=Han}+’|《\p{Script=Han}+》|〈\p{Script=Han}+〉)([^'‘’《》〈〉]*)$/u;
        const a = title.exec(source), b = title.exec(value);
        if (a && b && match.index > b[1].length && match.index + match[0].length < b[1].length + b[2].length &&
            a[2].slice(1,-1) === b[2].slice(1,-1) &&
            ![a,b].some(m => /\p{Script=Latin}$/u.test(m[1]) || /^\p{Script=Latin}/u.test(m[3]))) return value;
      }
    }
    if (!match || number(match[2]) !== hour ||
        (period && period !== (/(?:下午|傍晚|晚上|晚間)/u.test(match[1]) ? 'pm' : 'am')) ||
        /[點時刻半分秒:：0-9０-９]|[，,；;。]\s*\S|(?:早上|上午|下午|晚上|晚間|大約|大概|接近|差不多|將近|快到)/u.test(value.replace(match[0],''))) return value;
    return value.replace(match[0], match[0].replace(/鐘$/u,'') + (minute === 30 ? '半' : minute === 15 ? '一刻' : '四十五分'));
  }

  // Preserve a single, verbatim Han name or title. A lone apostrophe,
  // two possessives, mixed scripts and non-prose labels prove nothing.
  function preserveQuotedLiteral(initial, value, source) {
    // The only explicitly marked Han title is reproduced verbatim.
    if (initial !== value && /[《〈]/u.test(initial)) {
      const title = /^[^《》〈〉]*(《\p{Script=Han}+》|〈\p{Script=Han}+〉)[^《》〈〉]*$/u;
      const quoted = title.exec(initial)?.[1];
      if (quoted && quoted === title.exec(source)?.[1])
        value = value.replace(/《[^《》〈〉]*》|〈[^《》〈〉]*〉/u, () => quoted);
    }
    if (initial === value || !/['‘]/u.test(initial) || !/[.!?。！？]$/u.test(source) ||
        /[\p{N}\p{Cc}()[\]{}|_:;=\\/]/u.test(source + initial)) return value;
    const pair = /^([^'‘’]*)('\p{Script=Han}+'|‘\p{Script=Han}+’)([^'‘’]*)$/u;
    const a = pair.exec(source), b = pair.exec(initial);
    if (!a || !b || a[2].slice(1,-1) !== b[2].slice(1,-1) ||
        [a, b].some(m => /\p{Script=Latin}$/u.test(m[1]) || /^\p{Script=Latin}/u.test(m[3]))) return value;
    // Restore only the quoted span. Retain corrections to the surrounding prose.
    return value.replace(/'[^'‘’]*'|‘[^'‘’]*’/u, () => b[2]);
  }

  // Only polish an eligible final paragraph. Preserve speech and glossaries.
  function fluentProse(value, source, direction, report = false) {
    if (!['en-zh', 'ja-zh'].includes(direction) ||
        /[「」『』“”"<>@#\x60]/u.test(source + value) ||
        /(?:さん|ちゃん|さま|くん|様)/u.test(source) ||
        /(?:\b([a-z]{2,})\s+\1\b|([ぁ-んァ-ン一-龥]{2,6})\2)/iu.test(source)) return value;
    const initial = value;
    if (direction === 'ja-zh') value = omitAddedSpeaker(value, source, report);
    if (direction === 'en-zh') value = englishProse(value, source);
    value = preserveAge(value, source, direction);
    value = preserveMinutes(value, source, direction);
    value = physicalTerms(value, source, direction);
    value = proseStructure(value, source, direction);
    // Taiwan phrase conversion also uses technical translations in prose.
    // Restrict disambiguation to a matching source sense and a single occurrence.
    const technical = /(?:オブジェクト|不動産|物件|物体|実体|プログラム|コード|データベース|ソフトウェア|\b(?:object|objects|software|database|class|property|real estate|instance|code)\b)/iu;
    if (!technical.test(source) && value.indexOf('物件') === value.lastIndexOf('物件') &&
        /(?:対象(?:者|は|が|を|と|に|となる|となった|で)|\b(?:eligible|eligibility|target audience|intended for|open to)\b)/iu.test(source) &&
        /(?:者|人|学生|子供|児童|生徒|団体|市民|住民|家族|高齢|大人|親子|職員|従業員|\b(?:students?|residents?|people|visitors?|adults?|children|members?|families|participants?)\b)/iu.test(source)) {
      value = value.replace('物件', '對象');
    }
    if (/(?:向かい|向こう側|正面|反対側|\b(?:opposite|across (?:the|a) (?:street|road|river|square|way))\b)/iu.test(source) &&
        !/(?:麺|めん|パン|小麦|ラーメン|\b(?:noodles?|bread|flour|pasta|dough)\b)/iu.test(source)) {
      value = value.replace(/對麵(?![包粉食線糰條館湯團])/gu, '對面');
    }
    value = value.replace(/(仍然|已經|同時|其實|依然|原本|必須|只能|應該|可以|因此|於是|但是|如果|由於|後來|然後)\1(?=[\p{Script=Han}])/gu, '$1')
      .replace(/(?:可以能夠|能夠可以)(?=[\p{Script=Han}])/gu, '可以')
      .replace(/(?:依然仍然|仍然依然)(?=[\p{Script=Han}])/gu, '仍然')
      .replace(/(?:因為由於|由於因為)(?=[\p{Script=Han}])/gu, '因為');
    return preserveQuotedLiteral(initial, value, source);
  }

  // Only a literal, current, visible first-party article paragraph may supply context.
  // Treat absent checks as denials. Never read form values, attributes or hidden siblings.
  const privateArea = 'form,input,textarea,select,button,a,dialog,iframe,frame,[contenteditable],[inert],[hidden],[aria-hidden="true" i],[aria-live],[role],[translate="no"],.notranslate,[data-private],[data-sensitive],[data-secret],[data-personal],[data-no-translate-context],[data-no-translate],[data-nosnippet],[autocomplete],[itemprop="comment"],[class*="chat" i],[class*="comment" i],[class*="private" i],[id*="chat" i],[id*="comment" i],[id*="private" i]';
  const sensitive = /(?:[\p{C}\p{N}@<>:/\\#=]|\b(?:password|passcode|personal|private|medical|address|phone|contact|account|email|secret|credential|token|bank|login|patient|passport|identification|confidential)\b|さん|ちゃん|くん|様|氏|さま|住所|番号|口座|連絡先|本名|氏名|秘密|鍵|勤務先|暗証|個人情報|病歴|認証|パスワード|メール|生年月日|電話|非公開|機密|ログイン|健康保険|振込|身分証|アカウント|マイナンバー|クレジット|取引先|患者|郵便|生まれ|家族構成|契約番号|社員証|社員番号|居住地|自宅|診療|既往症|処方箋|免許証|暗号|口外禁止|振込先|本人確認)/iu;
  // A semantic section is a boundary. Text between two paragraphs also breaks adjacency.
  function precedingParagraph(node) {
    let sibling = node?.previousSibling;
    while (sibling?.nodeType === 3 && !sibling.nodeValue.trim()) sibling = sibling.previousSibling;
    return sibling?.nodeType === 1 && sibling.matches('p') ? sibling : null;
  }
  function readableParagraph(node, blocks, run, direction) {
    const entry = blocks.get(node);
    if (!node?.isConnected || !node.matches(':is(main > article,body > article,main > article > section,body > article > section) > p') || !entry?.source || entry.run !== run ||
        !node.checkVisibility?.({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}) ||
        node.closest(privateArea + ',aside,nav,footer,blockquote,figure,details,pre,code')) return '';
    const text = node.firstChild;
    if (text?.nodeType !== 3 || entry.source !== text.nodeValue.trim() || sensitive.test(text.nodeValue) ||
        [...node.childNodes].slice(1).some(n => n.nodeType !== 1 || !n.matches('span.vlr-tr[data-vlr]'))) return '';
    const language = node.closest('[lang]')?.lang || document.documentElement.lang;
    if (directionFor(entry.source, 'zh', language) !== direction) return '';
    return visibleReference(node, text) ? entry.source : '';
  }
  function visibleReference(node, text) {
    for (let el = node; el; el = el.parentElement) {
      const css = getComputedStyle(el);
      if (css.clipPath !== 'none' || css.webkitLineClamp !== 'none' || css.contentVisibility === 'hidden' ||
          css.clip !== 'auto' || css.maskImage !== 'none' || css.filter !== 'none' ||
          css.visibility !== 'visible' || Number(css.opacity) < .5 || parseFloat(css.fontSize) < 8 ||
          /hidden|clip/u.test(css.overflowX) && el.scrollWidth > el.clientWidth ||
          /hidden|clip/u.test(css.overflowY) && el.scrollHeight > el.clientHeight) return false;
    }
    const style = getComputedStyle(node);
    if ([style.color, style.webkitTextFillColor].some(color => /transparent|rgba\([^)]*,\s*0(?:\.0+)?\)$/iu.test(color)) ||
        (style.webkitTextSecurity && style.webkitTextSecurity !== 'none')) return false;
    const range = document.createRange();
    range.selectNodeContents(text);
    const lines = [...range.getClientRects()];
    if (!lines.length || lines.some(r => r.width < 1 || r.height < 7 || r.top < 0 || r.bottom > innerHeight ||
        r.left < 0 || r.right > innerWidth || !node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)))) return false;
    return true;
  }
  function eligiblePage() {
    return !(location.protocol !== 'https:' || location.search || location.hash || location.username || location.password ||
        document.visibilityState !== 'visible' || window.top !== window ||
        /(?:^|\.)(?:youtube\.com|twitch\.tv|discord\.com|x\.com|twitter\.com|tiktok\.com|bilibili\.com)$/iu.test(location.hostname) ||
        /(?:^|[./_-])(?:inbox|mail|messages?|drafts?|contacts?|personal|direct|conversations?|chats?|compose|billing|private|accounts?|settings|profile|password|checkout|payments?|login|signup|secure|patients?)(?=[./_-]|$)/iu.test(location.hostname + location.pathname));
  }
  function articleAllowed(owner) {
    return eligiblePage() && !(!owner?.matches(':is(main > article,body > article,main > article > section,body > article > section) > p') || owner.closest('article')?.querySelector(privateArea));
  }

  // A definite noun repeated within a short, uninterrupted section can
  // refer to an earlier paragraph. If the local sentence is sufficient, use it.

  // Prefer one previously introduced subject, never a concatenation. Reuse the
  // same guarded paragraph reader for every intervening paragraph. A setting
  // with competing meanings must not select a different reference on its own.
  function topicReference(prev, blocks, run, current, near) {
    if (!near || /\b(?:he|she|this|that|they|it|these|those|them|instead|however|therefore)\b/iu.test(current)) return '';
    const referent = /\b(?:the|its|their) (?:same )?(owners?|staff|crews?|teams?|operators?|members?|company|office|club|shop|station|centre|center|council|museum|hotel|theatre|theater|service|store|department|board|school|bank|coach|class|plant)\b/iu.exec(current);
    if (!referent) return '';
    const key = referent[1].toLowerCase().replace(/s$/u,'');
    const includes = s => s.toLowerCase().split(/[^a-z]+/u).some(w=>w.replace(/s$/u,'')===key);
    // An explicit introduction normally beats a more distant association.
    if (includes(near)) return near;
    const links = [
      [ /^(?:crew|operator|company)$/u, /\b(?:boats?|deck|docks?|fishing|ferr(?:y|ies)|ship|vessels?|sailing|sailors?|harbou?r|ports?)\b/iu ],
      [ /^(?:crew|operator|company)$/u, /\b(?:aircraft|airports?|airlines?|pilots?|flights?|plane|passenger jet)\b/iu ],
      [ /^(?:crew|operator|company)$/u, /\b(?:railways?|trains?|railroad|locomotive|subway|platforms?)\b/iu ],
      [ /^(?:crew|operator|company)$/u, /\b(?:actors?|cameras?|film|movies?|theatre|theater|studio|concerts?|rehearsals?|playwright)\b/iu ],
      [ /^(?:owner|shop|store|service)$/u, /\b(?:shops?|custom(?:er|ers)|retail|market|merchants?|business|sales|stalls?|traders?|store|bakery|restaurants?|cafes?)\b/iu ],
      [ /^(?:owner|office|store)$/u, /\b(?:houses?|residents?|tenants?|flats?|housing|properties|buildings?|apartments?|landlords?)\b/iu ],
      [ /^(?:member|coach|team|club)$/u, /\b(?:football|swimming|athletes?|soccer|baseball|basketball|tournament|players?|stadium|racing|championship)\b/iu ]
    ].filter(([noun]) => noun.test(key)).map(([,context])=>context);
    if (links.some(re=>re.test(near))) return near;
    const candidates = [];
    let cursor = prev;
    for (let n=0;n<7;n++) {
      cursor = precedingParagraph(cursor);
      if (!cursor) break;
      const source = readableParagraph(cursor, blocks, run, 'en-zh');
      if (!source) break;
      const line = previousExcerpt(source, 'en-zh');
      if (!line || /["“”]/u.test(line)) break;
      if (includes(line)) return line;
      links.forEach((re,i)=>{if (re.test(line)) candidates.push([i,line]);});
    }
    return candidates.length && new Set(candidates.map(([i])=>i)).size===1 ? candidates[0][1] : '';
  }

  function englishReference(prev, blocks, run, current, excerpt) {
    const priorTopic = topicReference(prev, blocks, run, current, excerpt);
    if (priorTopic) return priorTopic;
    if (!excerpt || !/\b(?:the|their|its|these|those|same|another|now)\b/iu.test(current) ||
        /^(?:this|that|they|she|he|it|these|those|there|so|but|yet|however|then|instead|as a result)\b/iu.test(current)) return excerpt;
    const words = text => new Set((text.toLowerCase().match(/[a-z]{5,}/gu) || [])
      .filter(word => !/^(?:another|after|before|could|every|first|following|having|later|might|other|second|several|since|still|their|there|these|those|through|under|until|where|which|while|would|years?)$/u.test(word))
      .map(word => word.replace(/([^s])s$/u, '$1')));
    const shift = /\bnow\b/iu.test(current) && !/\b(?:from now|until now|now that|by now|then|now and then)\b/iu.test(current);
    const nearby = words(excerpt);
    const targets = [...current.toLowerCase().matchAll(/\b(?:the|their|its|these|those|another) (?:same )?([a-z]{5,})\b/gu)]
      .flatMap(m => [...words(m[1])]);
    if (!shift && (!targets.length || targets.some(w => nearby.has(w)))) return excerpt;
    let cursor = prev;
    for (let i = 0; i < 3; i++) {
      cursor = precedingParagraph(cursor);
      if (!cursor) break;
      const text = readableParagraph(cursor, blocks, run, 'en-zh');
      if (!text) break;
      const complete = previousExcerpt(text, 'en-zh');
      if (!complete) break;
      if (shift && /\b(?:used to|in the past|previously|formerly|last year)\b/iu.test(complete)) return complete;
      const earlier = words(complete);
      if (targets.some(w => earlier.has(w))) return complete;
    }
    return excerpt;
  }

  // Only for a single Japanese sentence on the local article path. These are
  // lexical senses, not completions. Do not attach the preceding paragraph.
  function articleSense(text, direction) {
    if (direction !== 'ja-zh' || text.length > 180 || !/^[^。！？\n「」『』“”"@#:<>]+。$/u.test(text) ||
        /(?:配信|実況|ゲーム|視聴者|コメント|チャンネル|ニックネーム|ハンドル|ユーザー|アカウント|投稿|[VＶ]Tuber)/iu.test(text)) return [];
    // A delivery containing a physical object. Do not infer this from the word
    // for an arrival alone, as the honorific and the counter are homographs.
    if (/(?:届いた|届いていた|運ばれた|送られた|送られてきた|配達された)方には、?[^、。]{1,26}が(?:何も|たくさん|すでに|まだ)?入ってい(?:た|ます|る|ました|ません|ない|なかった|ませんでした)。$/u.test(text) &&
        (text.match(/方/gu)||[]).length===1 &&
        !/(?:さん|くん|先生|氏|様|方々|体内|身体|体に|人|患者|職員|選手|参加者|連絡|案内|用事|予約|予定|気合|保険|心|電源|名前|気持ち|担当|依頼|電話)/u.test(text)) {
      return [{source:'方',target:'那個'}];
    }
    // Direction of a benefactive motion verb. Keep the source person intact
    // and let the model supply its own noun phrase and inflection.
    if (/(?:私|僕|わたし|うちの|おれ|俺|自分|あなた|君|こちら|あげた|もら|友人の|連絡先|暗証)/u.test(text) ||
        (text.match(/が/gu)||[]).length!==1 || (text.match(/を/gu)||[]).length!==1 ||
        !/が[^，、は]{1,24}(?:た|だ)[\p{Script=Han}\p{Script=Katakana}ーぁ-ん]{1,16}を/u.test(text)) return [];
    const m = /を((届けに来て|見せに来て)くれ(?:た|ました))。$/u.exec(text);
    if (!m) return [];
    return m[2] === '届けに来て' ? [{source:m[2],target:'送來'}] : [{source:m[1],target:'拿來給我看'}];
  }

  function eligibleLead(node, blocks, run, direction) {
    return document.visibilityState === 'visible' && articleAllowed(node) &&
      !!readableParagraph(node, blocks, run, direction);
  }
  // Only the normal visibility checks may select a reference for transport.
  // For a reply already in flight, watch the approved text and its adjacency
  // without requiring the reader to stay in the original viewport.
  function articleHeading(owner, blocks, direction, run, remember) {
    const heading = selectArticleHeading(owner, blocks, direction, run);
    if (heading && remember) {
      const parent = owner.parentElement, path = [];
      let cursor = owner, found = false;
      for (let n = 0; n < 8; n++) {
        const node = precedingParagraph(cursor), source = blocks.get(node)?.source;
        if (!source) break;
        path.push({node, source});
        if (previousExcerpt(source, direction) === heading) { found = true; break; }
        cursor = node;
      }
      remember(() => found && owner.parentElement === parent && path.every(({node, source}, i) => {
        const entry = blocks.get(node);
        return node.isConnected && node.parentElement === parent && entry?.run === run && entry.source === source &&
          precedingParagraph(i ? path[i-1].node : owner) === node && !node.closest(privateArea) &&
          node.firstChild?.nodeType === 3 && node.firstChild.nodeValue.trim() === source &&
          [...node.childNodes].slice(1).every(n => n.nodeType === 1 && n.matches('span.vlr-tr[data-vlr]'));
      }));
    }
    return heading;
  }
  function selectArticleHeading(owner, blocks, direction, run) {
    if (!run || !articleAllowed(owner)) return '';
    const prev = precedingParagraph(owner);
    if (!prev || prev.parentElement !== owner.parentElement || !prev.matches('p')) return '';
    const current = readableParagraph(owner, blocks, run, direction);
    if (!current || ageCondition(current, direction)) return '';
    // In a negative nominal predicate, a preceding positive description can
    // cause the decoder to repeat its polarity. Keep pairing independent.
    if (direction === 'ja-zh' && /(?:た|だ)(?:もの|物)では(?:ない|なかった|ありません|ありませんでした)。$/u.test(current)) return '';
    const original = readableParagraph(prev, blocks, run, direction);
    if (!original) return '';
    const excerpt = previousExcerpt(original, direction);
    if (direction === 'en-zh') return englishReference(prev, blocks, run, current, excerpt);
    if (!excerpt || direction !== 'ja-zh') return excerpt;
    // Require a visible, uninterrupted chain in a short section. Prefer
    // a nearby sentence for negation, contrast, people and time.
    if (/(?:[「」『』]|以来|以降|以前|前後|この間|その間|その後|そのあと|それから|その前|この前|その時|直後|直前)/u.test(current)) return '';
    if (current.includes('まで')) {
      // A destination, unlike a time boundary, can safely use a nearby referent.
      return /(?:駅|港|入口|出口|学校|交差点|停留所|会場|公園|終点|店|工場|現場|広場|橋|建物)まで(?:歩|走|行|来|向か|戻|運|送)/u.test(current) ? excerpt : '';
    }
    // A demonstrative object or a contrast normally points to the
    // adjacent paragraph, even if the section starts with a broader topic.
    if (refersBack(current) || /(?:ではなく|一方|しかし|ところが|むしろ|それに対して|反対に|逆に|[一二三四両]人|彼ら|彼女)/u.test(current)) return excerpt;
    let first = prev;
    for (let n = 1; n < 8 && precedingParagraph(first); ++n) {
      const prior = precedingParagraph(first);
      if (!readableParagraph(prior, blocks, run, direction)) return excerpt;
      first = prior;
    }
    if (first === prev || !first.previousElementSibling?.matches('h1,h2,h3')) return excerpt;
    if (/(?:氏|者|士|学生|職員|先生|選手|運転手|係|店主|市|町|部|社|組合|協会|委員会|子ども|子供|住民|会員|部員|一行|ら|たち)(?:が|は|も)/u.test(original)) return excerpt;
    const subject = previousExcerpt(blocks.get(first).source, direction);
    if (!subject) return excerpt;
    // Prefer an article's explicit subject for a return, unless the closer topic is financial.
    if (/(?:返却|返す|返し)/u.test(current)) {
      if (/(?:返済|融資|貸し?付|銀行|借入|借金|債務|ローン|利息|金利|代金|料金|現金|支払|お金|円|返金|保証金)/u.test(excerpt)) return excerpt;
      if (/(?:貸し?出|借り|レンタル)/u.test(subject)) return subject;
    }
    // An explicit link to the nearby subject outranks an older topic.
    const terms = current.match(/[\p{Script=Han}]{2,}|[\p{Script=Katakana}ー]{3,}/gu) || [];
    if (terms.some(word => excerpt.includes(word) && !subject.includes(word))) return excerpt;
    return subject;
  }

  /* VocaLume page planner. Source: jammaru/sakutto v1.15.2
   * packages/core/src/engine/text/{sentences,tokens,plan}.ts
   *
   * MIT License
   *
   * Copyright (c) 2026 jammaru
   *
   * Permission is hereby granted, free of charge, to any person obtaining a copy
   * of this software and associated documentation files (the "Software"), to deal
   * in the Software without restriction, including without limitation the rights
   * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   * copies of the Software, and to permit persons to whom the Software is
   * furnished to do so, subject to the following conditions:
   *
   * The above copyright notice and this permission notice shall be included in all
   * copies or substantial portions of the Software.
   *
   * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
   * SOFTWARE.
   */
  const sakutto = (() => {
    // upstream/sentences.ts
    var DEFAULT_SENTENCE_THRESHOLD = 250;
    var DEFAULT_MAX_CHUNK_CHARS = 450;
    var DEFAULT_PIECE_CHARS = 600;
    var NO_SPACE_TARGETS = /* @__PURE__ */ new Set([
      "ja",
      "ja-easy",
      "zh-hans",
      "zh-hant",
      "th"
    ]);
    var TERMINATORS = /* @__PURE__ */ new Set([".", "!", "?", "。", "！", "？", "…"]);
    var CLOSERS = /* @__PURE__ */ new Set([
      '"',
      "'",
      "”",
      "’",
      ")",
      "]",
      "}",
      "）",
      "］",
      "」",
      "』",
      "】",
      "〕",
      "〉",
      "》"
    ]);
    var PLACEHOLDER_TAG_NAME = String.raw`i\d+|b|i|u|s|span|strong|small|sub|sup`;
    var PLACEHOLDER_TAG_SOURCE = `<(\\/?)(${PLACEHOLDER_TAG_NAME})>`;
    var PLACEHOLDER_TAG_EXACT = new RegExp(`^${PLACEHOLDER_TAG_SOURCE}$`);
    var HTML_LIKE_TAG_EXACT = /^<\/?[A-Za-z][\w-]*\d*>$/u;
    function placeholderTagPattern() {
      return new RegExp(PLACEHOLDER_TAG_SOURCE, "g");
    }
    function structuralTagOffsets(text) {
      const offsets = /* @__PURE__ */ new Set();
      const stack = [];
      for (const match of text.matchAll(placeholderTagPattern())) {
        if (match.index === void 0) continue;
        const name = match[2];
        if (!name) continue;
        if (match[1] !== "/") {
          stack.push({ name, start: match.index });
          continue;
        }
        let openIndex = -1;
        for (let index = stack.length - 1; index >= 0; index -= 1) {
          if (stack[index]?.name === name) {
            openIndex = index;
            break;
          }
        }
        if (openIndex === -1) continue;
        const open = stack[openIndex];
        if (!open) continue;
        stack.length = openIndex;
        offsets.add(open.start);
        offsets.add(match.index);
      }
      return offsets;
    }
    var ABBREVIATIONS = /* @__PURE__ */ new Set([
      "approx",
      "corp",
      "dept",
      "dr",
      "e.g",
      "est",
      "etc",
      "fig",
      "i.e",
      "inc",
      "jr",
      "ltd",
      "mr",
      "mrs",
      "ms",
      "no",
      "prof",
      "sr",
      "st",
      "u.k",
      "u.s",
      "vol",
      "vs"
    ]);
    function findProtectedRanges(text, protectPlaceholderTags = true) {
      const ranges = [];
      const patterns = [
        /(?:https?:\/\/|www\.)[^\s<>"'）)】」』]+/giu,
        // Try an email once per run, even in paragraphs written without spaces.
        /(?<=^|[\s<>()"'])[^\s<>()"']+@[^\s<>()"']+\.[a-z]{2,}/giu,
        ...protectPlaceholderTags ? [placeholderTagPattern()] : []
      ];
      for (const pattern of patterns) {
        for (const match of text.matchAll(pattern)) {
          if (match.index === void 0) continue;
          ranges.push({ start: match.index, end: match.index + match[0].length });
        }
      }
      return ranges.sort((a, b) => a.start - b.start);
    }
    function insideRange(ranges, index) {
      return ranges.some((range) => index >= range.start && index < range.end);
    }
    function isAsciiWordCharacter(character) {
      return /[A-Za-z0-9_]/u.test(character);
    }
    function isAbbreviation(text, periodIndex) {
      let start = periodIndex;
      while (start > 0 && /[A-Za-z.&]/.test(text[start - 1] ?? "")) start -= 1;
      const word = text.slice(start, periodIndex).toLowerCase().replace(/^[("\u2018\u201c]+/u, "");
      return word.length > 0 && (ABBREVIATIONS.has(word) || /^[a-z]$/u.test(word));
    }
    function isCjkTerminator(character) {
      return character !== "." && character !== "!" && character !== "?";
    }
    function pushTrimmedRange(ranges, text, start, end) {
      let first = start;
      let last = end;
      while (first < last && /\s/u.test(text[first] ?? "")) first += 1;
      while (last > first && /\s/u.test(text[last - 1] ?? "")) last -= 1;
      if (last > first) ranges.push({ start: first, end: last });
    }
    function rawSentenceRanges(text, ranges) {
      const sentences = [];
      let start = 0;
      let index = 0;
      while (index < text.length) {
        const character = text[index] ?? "";
        if (!TERMINATORS.has(character) || insideRange(ranges, index)) {
          index += 1;
          continue;
        }
        let end = index + 1;
        while (end < text.length && TERMINATORS.has(text[end] ?? "")) end += 1;
        while (end < text.length && CLOSERS.has(text[end] ?? "")) end += 1;
        const next = text[end];
        const followedBySpace = next === void 0 || /\s/u.test(next);
        const cjkBreak = isCjkTerminator(character) && next !== void 0 && !isAsciiWordCharacter(next);
        if (!followedBySpace && !cjkBreak) {
          index = end;
          continue;
        }
        if (character === "." && isAbbreviation(text, index)) {
          index = end;
          continue;
        }
        const before = text[index - 1] ?? "";
        if (character === "." && /\d/u.test(before) && next !== void 0 && /\d/u.test(next)) {
          index = end;
          continue;
        }
        pushTrimmedRange(sentences, text, start, end);
        start = end;
        index = end;
      }
      pushTrimmedRange(sentences, text, start, text.length);
      return sentences;
    }
    function structuralDepthAt(text) {
      const structural = structuralTagOffsets(text);
      const events = [];
      for (const match of text.matchAll(placeholderTagPattern())) {
        if (match.index === void 0 || !structural.has(match.index)) continue;
        events.push({ offset: match.index, delta: match[1] === "/" ? -1 : 1 });
      }
      return (offset) => {
        let depth = 0;
        for (const event of events) {
          if (event.offset >= offset) break;
          depth += event.delta;
        }
        return depth;
      };
    }
    function joinChunks(left, right) {
      const needsSpace = !/[\s\u3000-\u303f\uff00-\uffef]$/u.test(left);
      return needsSpace ? `${left} ${right}` : `${left}${right}`;
    }
    function mergeUnbalanced(text, ranges, protectPlaceholderTags = true) {
      const depthAt = protectPlaceholderTags ? structuralDepthAt(text) : () => 0;
      const merged = [];
      let current = "";
      for (const range of ranges) {
        const chunk = text.slice(range.start, range.end);
        current = current.length > 0 ? joinChunks(current, chunk) : chunk;
        if (depthAt(range.end) === 0) {
          merged.push(current);
          current = "";
        }
      }
      if (current.length > 0) merged.push(current);
      return merged;
    }
    function findSplitIndex(text, limit, protectPlaceholderTags = true) {
      const structural = protectPlaceholderTags ? structuralTagOffsets(text) : /* @__PURE__ */ new Set();
      let depth = 0;
      let bestSpace = -1;
      let bestSafe = -1;
      let index = 0;
      while (index < text.length) {
        if (text[index] === "<") {
          const end = text.indexOf(">", index + 1);
          if (end !== -1 && end > index + 1) {
            const tag = text.slice(index, end + 1);
            if (HTML_LIKE_TAG_EXACT.test(tag)) {
              if (protectPlaceholderTags && PLACEHOLDER_TAG_EXACT.test(tag) && structural.has(index)) {
                if (tag.startsWith("</")) {
                  depth = Math.max(0, depth - 1);
                } else {
                  depth += 1;
                }
              }
              index = end + 1;
              continue;
            }
          }
        }
        if (depth === 0 && index <= limit && index > 0) {
          bestSafe = index;
          if (/\s/u.test(text[index] ?? "")) bestSpace = index;
        }
        index += 1;
      }
      return bestSpace > 0 ? bestSpace : bestSafe;
    }
    function splitLongChunk(chunk, maxChunkChars, protectPlaceholderTags = true) {
      if (chunk.length <= maxChunkChars) return [chunk];
      const pieces = [];
      let rest = chunk;
      while (rest.length > maxChunkChars) {
        const splitIndex = findSplitIndex(rest, maxChunkChars, protectPlaceholderTags);
        if (splitIndex <= 0) break;
        const piece = rest.slice(0, splitIndex).trim();
        if (piece.length > 0) pieces.push(piece);
        rest = rest.slice(splitIndex).trim();
      }
      if (rest.length > 0) pieces.push(rest);
      return pieces;
    }
    function chunkForTranslationMode(text, maxChars, protectPlaceholderTags) {
      const trimmed = text.trim();
      if (trimmed.length === 0) return [];
      if (trimmed.length <= maxChars) return [trimmed];
      const sentences = mergeUnbalanced(
        trimmed,
        rawSentenceRanges(trimmed, findProtectedRanges(trimmed, protectPlaceholderTags)),
        protectPlaceholderTags
      );
      const pieces = [];
      let current = "";
      for (const sentence of sentences.flatMap(
        (chunk) => splitLongChunk(chunk, maxChars, protectPlaceholderTags)
      )) {
        const joined = current.length > 0 ? joinChunks(current, sentence) : sentence;
        if (current.length > 0 && joined.length > maxChars) {
          pieces.push(current);
          current = sentence;
          continue;
        }
        current = joined;
      }
      if (current.length > 0) pieces.push(current);
      return pieces;
    }
    function chunkForTranslation(text, maxChars = DEFAULT_PIECE_CHARS) {
      return chunkForTranslationMode(text, maxChars, true);
    }
    function sentenceSeparator(tgt) {
      return NO_SPACE_TARGETS.has(tgt.trim().toLowerCase()) ? "" : " ";
    }
    function joinTranslatedSentences(parts, tgt) {
      const cleaned = parts.map((part) => part.trim()).filter((part) => part.length > 0);
      if (cleaned.length === 0) return "";
      return cleaned.join(sentenceSeparator(tgt));
    }

    // upstream/tokens.ts
    var CJK_CHARACTER = /[\u2e80-\u2eff\u3000-\u303f\u3040-\u30ff\u3100-\u312f\u31a0-\u31bf\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef\uac00-\ud7af]/u;
    var WHITESPACE = /\s/u;
    var EXTENDED_PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
    var BYTE_FALLBACK_TOKENS = 8;
    var BMP_SYMBOL_TOKENS = 1;
    var DIGIT_TOKENS = 1;
    var PUNCTUATION_TOKENS = 0.5;
    var SCRIPT_TOKENS = [
      [256, 591, 1.7],
      // Latin Extended-A and -B: the letters of Polish, Turkish, Vietnamese
      [880, 1023, 1],
      // Greek
      [1024, 1327, 0.9],
      // Cyrillic
      [1328, 1423, 1.15],
      // Armenian
      [1424, 1535, 1],
      // Hebrew
      [1536, 1791, 1.1],
      // Arabic
      [1872, 1919, 1.1],
      // Arabic Supplement
      [2304, 2431, 1.3],
      // Devanagari
      [2432, 2559, 1.6],
      // Bengali
      [2560, 2687, 3.3],
      // Gurmukhi
      [2688, 2815, 3.3],
      // Gujarati
      [2816, 2943, 3.3],
      // Oriya
      [2944, 3071, 1.6],
      // Tamil
      [3072, 3199, 3.3],
      // Telugu
      [3200, 3327, 3.3],
      // Kannada
      [3328, 3455, 2.8],
      // Malayalam
      [3456, 3583, 3.3],
      // Sinhala
      [3584, 3711, 0.8],
      // Thai
      [3712, 4095, 3.3],
      // Lao, Tibetan
      [4096, 4255, 3.3],
      // Myanmar
      [4256, 4351, 1.05],
      // Georgian
      [4352, 4607, 1.2],
      // Hangul Jamo
      [4608, 5023, 3.3],
      // Ethiopic
      [6016, 6143, 3.3],
      // Khmer
      [7680, 7935, 1.7],
      // Latin Extended Additional: Vietnamese
      [44032, 55215, 1.2]
      // Hangul syllables
    ];
    function scriptTokens(point) {
      if (point < 256) return void 0;
      let low = 0;
      let high = SCRIPT_TOKENS.length - 1;
      while (low <= high) {
        const middle = low + high >> 1;
        const [first, last, tokens] = SCRIPT_TOKENS[middle];
        if (point < first) high = middle - 1;
        else if (point > last) low = middle + 1;
        else return tokens;
      }
      return void 0;
    }
    function isEmojiLike(point) {
      if (point === void 0) return false;
      if (point > 65535) return true;
      if (point === 65038 || point === 65039) return true;
      return EXTENDED_PICTOGRAPHIC.test(String.fromCodePoint(point));
    }
    function estimateTokens(text) {
      let cjk = 0;
      let other = 0;
      let spelled = 0;
      for (const character of text) {
        const dense = scriptTokens(character.codePointAt(0) ?? 0);
        if (dense !== void 0) {
          spelled += dense;
        } else if (CJK_CHARACTER.test(character)) {
          cjk += 1;
        } else if (!WHITESPACE.test(character)) {
          other += 1;
        }
      }
      return Math.max(1, Math.ceil(cjk / 2 + other / 4 + spelled));
    }
    var KANA = /[\u3040-\u30ff]/u;
    var HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;
    var HAN_WITHOUT_KANA_TOKENS = 0.85;
    function countSource(text) {
      const hanTokens = KANA.test(text) ? 0.5 : HAN_WITHOUT_KANA_TOKENS;
      let letters = 0;
      let verbatim = 0;
      let previous;
      let offset = 0;
      for (const character of text) {
        const point = character.codePointAt(0) ?? 0;
        const nextOffset = offset + character.length;
        const whitespace = point === 32 || point >= 9 && point <= 13 || point > 127 && point <= 65535 && WHITESPACE.test(character);
        if (!whitespace) {
          if (point > 65535) verbatim += BYTE_FALLBACK_TOKENS;
          else if (point === 8205 && (isEmojiLike(previous) || isEmojiLike(text.codePointAt(nextOffset)))) {
            verbatim += BYTE_FALLBACK_TOKENS;
          } else if (point === 65039 && isEmojiLike(previous)) verbatim += BYTE_FALLBACK_TOKENS;
          else if (nextOffset < text.length && text.charCodeAt(nextOffset) === 65039 && isEmojiLike(point)) {
            verbatim += BYTE_FALLBACK_TOKENS;
          } else if (point < 128) {
            if (point >= 48 && point <= 57) verbatim += DIGIT_TOKENS;
            else if (point >= 33 && point <= 47 || point >= 58 && point <= 64 || point >= 91 && point <= 96 || point >= 123 && point <= 126) {
              verbatim += PUNCTUATION_TOKENS;
            } else letters += 0.25;
          } else if (HAN.test(character)) letters += hanTokens;
          else if (CJK_CHARACTER.test(character)) letters += 0.5;
          else if (EXTENDED_PICTOGRAPHIC.test(character)) verbatim += BMP_SYMBOL_TOKENS;
          else letters += 0.25;
        }
        previous = point;
        offset = nextOffset;
      }
      return { letters, verbatim };
    }
    var PLACEHOLDER_TAG = /<\/?i\d+>/gu;
    var OUTPUT_FACTOR_HEADROOM = 1.25;
    var DEFAULT_OUTPUT_FACTOR = 2;
    var UNLISTED_OUTPUT_FACTOR = 4;
    var OUTPUT_FACTORS = {
      ja: DEFAULT_OUTPUT_FACTOR,
      "ja-easy": DEFAULT_OUTPUT_FACTOR,
      en: DEFAULT_OUTPUT_FACTOR,
      "zh-hans": 2.5,
      "zh-hant": 2.5,
      ca: 3,
      de: 3,
      es: 3,
      fr: 3,
      id: 3,
      it: 3,
      ko: 3,
      nl: 3,
      ceb: 3.5,
      et: 3.5,
      eu: 3.5,
      hr: 3.5,
      jv: 3.5,
      ms: 3.5,
      sl: 3.5,
      sr: 3.5,
      tl: 3.5,
      uz: 3.5,
      hu: 4,
      lt: 4,
      lv: 4,
      pl: 4,
      sk: 4,
      sw: 4,
      az: 4.5,
      vi: 4.5,
      ar: 5,
      th: 5,
      be: 5.5,
      bg: 5.5,
      ru: 5.5,
      he: 6,
      fa: 6.5,
      kk: 7,
      ka: 7.5,
      hi: 8.5,
      hy: 8.5,
      ne: 8.5,
      ur: 8.5,
      mr: 11,
      bn: 12,
      ta: 14,
      pa: 20.5,
      gu: 21.5,
      ml: 21.5,
      si: 22.5,
      te: 22.5,
      km: 26.5,
      my: 28.5
    };
    function outputFactor(tgt) {
      if (tgt === void 0) return DEFAULT_OUTPUT_FACTOR;
      return OUTPUT_FACTORS[tgt.trim().toLowerCase()] ?? UNLISTED_OUTPUT_FACTOR;
    }
    function expectedCompletionTokens(text, tgt) {
      const { letters, verbatim } = countSource(text.replace(PLACEHOLDER_TAG, ""));
      return Math.ceil(verbatim + letters * outputFactor(tgt) / OUTPUT_FACTOR_HEADROOM);
    }

    // upstream/plan.ts
    var DEFAULT_BATCHING = Object.freeze({
      maxSegmentTokens: 48,
      maxBatchTokens: 160
    });
    var MAX_BATCH_SEGMENTS = 8;
    var DEFAULT_PLAN_CONFIG = Object.freeze({
      ...DEFAULT_BATCHING,
      sentenceThreshold: DEFAULT_SENTENCE_THRESHOLD,
      maxChunkChars: DEFAULT_MAX_CHUNK_CHARS,
      pieceChars: DEFAULT_PIECE_CHARS
    });
    function toBatch(segments) {
      return {
        kind: "batch",
        segments,
        text: segments.map((segment) => segment.text.trim()).join("\n")
      };
    }
    function isBatchable(segment, config) {
      return !(segment.text.trim().length === 0 || segment.noBatch === true || segment.text.includes("\n") || segment.text.length > config.maxChunkChars || estimateTokens(segment.text) > config.maxSegmentTokens);
    }
    function planSegments(segments, config) {
      const items = [];
      let batch = [];
      const flush = () => {
        if (batch.length === 1) {
          const only = batch[0];
          if (only) items.push({ kind: "single", segment: only });
        } else if (batch.length > 1) {
          items.push(toBatch(batch));
        }
        batch = [];
      };
      for (const segment of segments) {
        const needsOwnRequest = !isBatchable(segment, config);
        if (needsOwnRequest) {
          flush();
          items.push({ kind: "single", segment });
          continue;
        }
        if (batch.length > 0) {
          const candidate = [...batch, segment];
          const tokens = estimateTokens(candidate.map((entry) => entry.text.trim()).join("\n"));
          if (tokens > config.maxBatchTokens || batch.length >= MAX_BATCH_SEGMENTS) flush();
        }
        batch.push(segment);
      }
      flush();
      return items;
    }
    function planWork(segments, config = DEFAULT_PLAN_CONFIG, eagerFirst = false) {
      if (!eagerFirst) return planSegments(segments, config);
      const index = segments.findIndex((segment) => isBatchable(segment, config));
      const first = index >= 0 ? segments[index] : void 0;
      if (!first) return planSegments(segments, config);
      return [
        ...planSegments(segments.slice(0, index), config),
        { kind: "single", segment: first },
        ...planSegments(segments.slice(index + 1), config)
      ];
    }

    // VocaLumeReaderPlan.ts
    return { chunkForTranslation, joinTranslatedSentences, planWork, estimateTokens, expectedCompletionTokens };
  })();

  // Match Sakutto 1.15.2 in-browser/engine.ts pieceChars with VocaLume's
  // smaller page envelope (the existing helper has 2,048 tokens per lane).
  function articlePieces(source, direction) {
    const cap = direction === 'ja-zh' ? 230 : 420;
    if (source.length <= cap || /<\/?i\d+>/iu.test(source)) return readerParts(source, cap);
    const perChar = (sakutto.estimateTokens(source) + sakutto.expectedCompletionTokens(source, 'zh-hant')) / source.length;
    const max = Math.max(24, Math.min(cap, Math.floor((2048 - 64) / perChar)));
    const parts = sakutto.chunkForTranslation(source, max);
    // Never lose a letter, split a name placeholder or introduce lone surrogates.
    // Keep the original URL guard for text exceeding this worker's envelope.
    if (!parts.length || parts.some(s => /[\uD800-\uDFFF]/u.test(s) || s.length > cap) ||
        parts.join('').replace(/\s/gu, '') !== source.replace(/\s/gu, '') ||
        (parts.length > 1 && /https?:\/\/|www\./iu.test(source))) return readerParts(source, cap);
    return parts;
  }
  const joinArticle = values => sakutto.joinTranslatedSentences(values, 'zh-hant');

  // Sakutto v1.15.2 session.takeBatch: short neighbours share one prompt,
  // joined by a plain newline. No marker is added, so the model reads the
  // same input as upstream. Limits per line and per request are upstream's.
  function lineBatch(texts, width) {
    const lines = [];
    let tokens = 0;
    for (const text of texts.slice(0, width)) {
      const cost = sakutto.estimateTokens(text);
      if (!text || /[\p{Cc}\u2028\u2029<>]/u.test(text) || cost > 48 || (lines.length && tokens + cost > 160)) break;
      lines.push(text);
      tokens += cost;
    }
    return lines.length < 2 ? null : {segments: lines, text: lines.join('\n')};
  }

  // Lines are matched by position only. A missing, extra or empty line
  // rejects the whole answer and every member is translated on its own.
  function acceptLines(text, sources) {
    if (typeof text !== 'string' || sources.length < 2 || sources.length > 8) return null;
    const lines = text.trim().split(/\r?\n/u).map(line => line.trim());
    if (lines.length !== sources.length || lines.some(line => !line || !/\p{Script=Han}/u.test(line))) return null;
    // Preserve the association between a number and its row. Never repair
    // reordered model output by shuffling it. Request independent translations.
    const digits = value => (value.normalize('NFKC').replace(/(\d),(?=\d{3}(?:\D|$))/gu,'$1')
      .match(/[0-9]+(?:\.[0-9]+)?/gu) || []).sort().join('/');
    // Spelled-out amounts may legitimately become digits. Without a
    // digit anywhere in the source we have no numeric row key to check.
    const anchors = sources.map(digits);
    if (anchors.some(Boolean) && anchors.some((group, i) => group !== digits(lines[i]))) return null;
    // Numeric bags alone miss swapped ratios (e.g. 1:4 vs 4:1), a
    // lost minus sign, or a percentage applied to the wrong amount.
    // If an explicit numeric notation cannot be aligned, fall back to
    // separate requests. Never infer or rewrite a unit or a time.
    if (anchors.some(Boolean)) {
      const qualifiers = text => {
        const value = text.normalize('NFKC').replace(/(\d),(?=\d{3}(?:\D|$))/gu, '$1');
        const result = [];
        for (const [pair] of value.matchAll(/[0-9]+(?:\s*[:/]\s*[0-9]+)+/gu))
          result.push(pair.replace(/\s/gu, ''));
        for (const [, sign, amount] of value.matchAll(/(?:^|[^0-9A-Za-z_])([−±+-])([0-9]+(?:\.[0-9]+)?)/gu))
          result.push((sign === '−' ? '-' : sign) + amount);
        for (const [, amount, unit] of value.matchAll(/([0-9]+(?:\.[0-9]+)?)\s*([%‰])/gu))
          result.push(amount + unit);
        return result.sort().join('|');
      };
      if (sources.some((source, i) => qualifiers(source) !== qualifiers(lines[i]))) return null;
    }
    // A negative can be rephrased positively, e.g. “not open” → “closed”.
    // Only retry if another row picks up a negative at the same time.
    // This catches misplaced instructions without rewriting any answer.
    const explicitNegative = /\b(?:not(?!\s+(?:only|just|necessarily)\b)|never|no(?![.])|[a-z]+n['’]t|cannot)\b|(?:ない|なくて|なかった|ません|禁止|不可|お断り)/iu;
    const negativeReading = /(?:不|勿|無|毋|禁|未|沒|免|嚴禁|切莫|請別|不得)/u;
    let lost = false, gained = false;
    for (let i = 0; i < lines.length; i++) {
      const from = explicitNegative.test(sources[i]), to = negativeReading.test(lines[i]);
      if (from && !to) lost = true;
      if (!from && to) gained = true;
    }
    if (lost && gained) return null;
    // Only a weekday lost by one row AND gained by another is evidence
    // of crossing. Do not guess abbreviations (Sat, Sun) or infer a day.
    if (sources.some(s => /曜|days?\b/iu.test(s))) {
      const days = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
      let missing = 0, extra = 0;
      for (let i = 0; i < sources.length; i++) {
        let from = 0, to = 0;
        for (const [, jp, en] of sources[i].matchAll(/([月火水木金土日])曜|\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)s?\b/giu))
          from |= 1 << (jp ? '月火水木金土日'.indexOf(jp) : days.indexOf(en.toLowerCase()));
        for (const [, day] of lines[i].matchAll(/(?:週|周|星期|禮拜|礼拜)\s*([一二三四五六日天])/gu))
          to |= 1 << (day === '天' ? 6 : '一二三四五六日'.indexOf(day));
        missing |= from & ~to;
        extra |= to & ~from;
      }
      if (missing & extra) return null;
    }
    // A retained abbreviation or model code is evidence of row placement.
    // Its absence alone proves nothing: it may have been translated. Never
    // inject spellings or shuffle lines, even if the swap looks obvious.
    const identifiers = value => (value.normalize('NFKC')
      .match(/[a-zA-Z0-9]+(?:[-_][a-zA-Z0-9]+)*/gu) || [])
      .filter(word => word.length >= 2 && word.length <= 40 &&
        (/^[A-Z]{2,}$/u.test(word) || (/[A-Za-z]/u.test(word) && /[0-9]/u.test(word))));
    const links = new Map();
    sources.forEach((source, i) => {
      for (const id of identifiers(source)) links.set(id, (links.get(id) || 0) | (1 << i));
    });
    if (links.size && lines.some((line, i) => identifiers(line).some(id =>
        links.has(id) && !(links.get(id) & (1 << i))))) return null;
    return lines;
  }

  // Navigation/list labels must be plain visible text. The only accepted
  // wrapper is a single text-only navigation link. Never read its href.
  function safeLabel(owner, source) {
    if (!eligiblePage() || sensitive.test(source) || sensitive.test(source.normalize('NFKC')) ||
        !owner.matches('nav li, nav a, aside li, article li, article td, article th') ||
        owner.closest('form,button,dialog,iframe,details,[data-no-translate-context],[data-private],[data-personal],[data-sensitive],[data-secret],[data-nosnippet],[hidden],[inert],[role],[contenteditable],[aria-live],[aria-hidden="true" i],[autocomplete],[class*="chat" i],[class*="comment" i],[class*="private" i],[id*="chat" i],[id*="comment" i],[id*="private" i]')) return false;
    const leaf = owner.matches('nav li') && owner.children.length === 1 && owner.firstElementChild.matches('a') ? owner.firstElementChild : owner;
    const node = leaf.firstChild;
    return owner.childNodes.length === 1 && leaf.childNodes.length === 1 && node?.nodeType === 3 &&
      !leaf.matches('[role],[aria-live],[data-no-translate-context],[contenteditable]') &&
      node.nodeValue.trim() === source && visibleReference(leaf, node);
  }

  // Every member is about to be sent by itself after the same page checks.
  // Require in addition one plain text node in an ordinary public article.
  function safeShortBody(owner, source) {
    const text = owner.firstChild;
    return articleAllowed(owner) && text?.nodeType === 3 && text.nodeValue.trim() === source &&
      ![...owner.childNodes].slice(1).some(n => n.nodeType !== 1 || !n.matches('span.vlr-tr[data-vlr]'));
  }

  function readerParts(source, limit = 230) {
    if (source.length <= limit || /<i\d+>/iu.test(source)) return splitLongText(source, 1500);
    const parts = [];
    let rest = source;
    while (rest.length > limit) {
      const window = rest.slice(0, limit);
      let cut = 0;
      for (const m of window.matchAll(/(?:[。！？]|[.!?](?=\s)|\n)[”’」』"]?/gu)) {
        if (m[0] === '.' && /\b(?:Dr|Ms|Mr|Mrs|Prof|St|e\.g|i\.e|[A-Z])$/u.test(window.slice(0,m.index))) continue;
        cut = m.index + m[0].length;
      }
      if (!cut) {
        cut = window.lastIndexOf(' ');
        if (cut < limit / 2) cut = /[\uD800-\uDBFF]/u.test(window.at(-1)) ? limit - 1 : limit;
        const token = /(?:https?:\/\/|www\.)\S*$/iu.exec(window);
        if (token && cut > token.index) cut = token.index || Math.min(1500, /^\S+/u.exec(rest)[0].length);
      }
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trimStart();
    }
    if (rest) parts.push(rest);
    return parts.filter(Boolean);
  }

  // Resolve ambiguous nouns within a single reading section. Nearby text
  // is used here only, and never attached to requests or stored in settings.
  function readingTerms(text, direction, context, user = [], figure = false) {
    if ((!context && !figure) || user.length || !direction.endsWith('-zh')) return user;
    const scope = context + ' ' + text;
    const hints = [];
    const add = (pattern, target) => {
      const source = text.match(pattern)?.[0];
      if (source && source !== text.trim()) hints.push({source, target});
    };
    if (direction === 'ja-zh') {
      const books = /図書館|図書室|蔵書|貸出中の本|借りた本/u.test(scope);
      const payment = /融資|銀行|借入|返済|ローン|債務|利息|借金|支払/u.test(scope);
      const equipment = /端末|機器|機材|車両|備品|レンタル|タブレット|ノートパソコン|自転車/u.test(text);
      if (equipment && !payment) {
        add(/返却期限|返却期日/u, '歸還期限');
      } else if (books && !payment && !/鍵/u.test(text)) {
        if (/返却期限|返却期日/u.test(text)) add(/返却期限|返却期日/u, '還書期限');
        else add(/返却日/u, '還書日');
      }
    } else if (direction === 'en-zh') {
      // A series in a chart can have a band. Require both a figure and
      // quantitative context. Do not change music, radio or age groups.
      if (figure && /\b(?:shaded|percentile|quantile|axis|plotted|median|by (?:day|week|month|year|quarter))\b/iu.test(text) &&
        /\b(?:narrow(?:er)?|wid(?:e|er|th)|thin(?:ner)?|thick(?:er)?|shaded|upper|lower|darker|lighter)\b/iu.test(text) &&
        !/\b(?:rock|jazz|music\w*|concerts?|singers?|artists?|stage|songs?|albums?|tour|festival|perform\w*|play\w*|marching|age|salary|radio|frequency|spectrum|wavelength|rubber|wrist|watch|wedding|confidence)\b/iu.test(text)) {
        add(/\bbands?\b/iu, '帶狀區域');
      }
      if (/\b(?:flights?|airports?|boarding pass|airline)\b/iu.test(scope) && !/\b(?:park|stadium|venue)\b/iu.test(scope)) {
        add(/\bgate(?= [A-Z]?\d)/iu, '登機門');
      }
      if (/\b(?:railway|train station|railroad|trains?)\b/iu.test(scope) && !/\b(?:software|digital|online|app)\b/iu.test(scope)) {
        add(/\bplatform(?= [A-Z]?\d)/iu, '月台');
      }
    }
    return hints;
  }

  /** Terms from a glossary that appear in the text, longest first. */
  function matchingTerms(text, glossary) {
    if (!Array.isArray(glossary)) return [];
    return glossary.filter(term => term?.source && text.includes(term.source))
      .sort((left, right) => right.source.length - left.source.length).slice(0, 12);
  }

  /** Parses "original → translation" lines (tab also accepted). Invalid lines are reported. */
  function parseGlossary(input) {
    const terms = new Map(), invalid = [];
    for (const [index, raw] of String(input || '').split(/\r?\n/u).entries()) {
      const line = raw.trim();
      if (!line) continue;
      const parts = line.split(/\s*(?:→|->|\t|=>)\s*/u);
      const [source, target] = parts.map(part => part?.trim());
      if (parts.length !== 2 || !source || !target || source.length > 80 || target.length > 80) { invalid.push(index + 1); continue; }
      terms.set(source, target);
    }
    return {terms: Array.from(terms, ([source, target]) => ({source, target})).slice(0, 500), invalid};
  }
  const formatGlossary = terms => (terms || []).map(term => `${term.source} → ${term.target}`).join('\n');

  // ---------- OCR: text boxes → speech bubbles / paragraphs ----------

  function quadBox(quad) {
    const xs = quad.map(point => point.x), ys = quad.map(point => point.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    return {x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y};
  }

  /**
   * Groups OCR regions into blocks a reader would translate together: one speech bubble,
   * one caption, one paragraph. Vertical columns read right to left; horizontal lines top
   * to bottom. Boxes join when they sit within about one character of each other.
   */
  function groupOcrRegions(regions, {minConfidence = 0.5} = {}) {
    const items = (regions || [])
      .filter(region => region && String(region.text || '').trim() && (region.recognitionConfidence ?? region.confidence ?? 1) >= minConfidence)
      .map(region => {
        const box = quadBox(region.quad);
        const vertical = region.vertical === true || box.h > box.w * 1.5;
        return {text: String(region.text).trim(), box, vertical, glyph: Math.max(4, vertical ? box.w : box.h)};
      });
    const parent = items.map((_, index) => index);
    const find = index => parent[index] === index ? index : (parent[index] = find(parent[index]));
    const near = (a, b) => {
      const reach = Math.min(a.glyph, b.glyph) * (a.vertical === b.vertical ? 1.0 : 0.4);
      const gapX = Math.max(0, Math.max(a.box.x, b.box.x) - Math.min(a.box.x + a.box.w, b.box.x + b.box.w));
      const gapY = Math.max(0, Math.max(a.box.y, b.box.y) - Math.min(a.box.y + a.box.h, b.box.y + b.box.h));
      const overlapX = Math.min(a.box.x + a.box.w, b.box.x + b.box.w) - Math.max(a.box.x, b.box.x);
      const overlapY = Math.min(a.box.y + a.box.h, b.box.y + b.box.h) - Math.max(a.box.y, b.box.y);
      const sameSize = Math.abs(a.glyph - b.glyph) <= Math.max(a.glyph, b.glyph) * 0.5;
      if (a.vertical && b.vertical) {
        // Neighbouring columns of one bubble share most of their height; pieces of one column stack.
        if (overlapY > Math.min(a.box.h, b.box.h) * 0.3) return gapX <= reach && sameSize;
        return gapY <= reach * 0.8 && overlapX > Math.min(a.box.w, b.box.w) * 0.5 && sameSize;
      }
      if (!a.vertical && !b.vertical) {
        // Pieces of one line sit side by side; lines of one paragraph stack with real horizontal
        // overlap. Two columns of a page share rows but never overlap, so they stay apart.
        if (overlapY > Math.min(a.box.h, b.box.h) * 0.5) return gapX <= reach * 0.8 && sameSize;
        return gapY <= reach * 0.9 && overlapX > Math.min(a.box.w, b.box.w) * 0.3 && sameSize;
      }
      return gapX <= reach && gapY <= reach;
    };
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) if (near(items[i], items[j])) parent[find(i)] = find(j);
    }
    const groups = new Map();
    items.forEach((item, index) => {
      const key = find(index);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    // A column of a scanned page arrives as one group; cut it into paragraphs where the gap
    // between lines is clearly wider than the usual line spacing.
    const paragraphs = members => {
      const rows = [];
      for (const item of [...members].sort((a, b) => (a.box.y + a.box.h / 2) - (b.box.y + b.box.h / 2))) {
        const row = rows[rows.length - 1];
        if (row && Math.abs(item.box.y + item.box.h / 2 - row.center) < item.glyph * 0.5) {
          row.items.push(item); row.bottom = Math.max(row.bottom, item.box.y + item.box.h);
        } else rows.push({items: [item], center: item.box.y + item.box.h / 2, top: item.box.y, bottom: item.box.y + item.box.h, glyph: item.glyph});
      }
      if (rows.length < 3) return [members];
      const gaps = rows.slice(1).map((row, index) => row.top - rows[index].bottom);
      const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
      const out = [[...rows[0].items]];
      gaps.forEach((gap, index) => {
        const row = rows[index + 1];
        if (gap > Math.max(median * 1.6, median + row.glyph * 0.35)) out.push([]);
        out[out.length - 1].push(...row.items);
      });
      return out;
    };
    const blocks = [];
    for (const group of groups.values()) for (const members of group.some(item => item.vertical) ? [group] : paragraphs(group)) {
      const vertical = members.filter(item => item.vertical).length > members.length / 2;
      members.sort((a, b) => vertical
        ? (b.box.x + b.box.w / 2) - (a.box.x + a.box.w / 2) || a.box.y - b.box.y
        : (a.box.y + a.box.h / 2) - (b.box.y + b.box.h / 2) || a.box.x - b.box.x);
      const x = Math.min(...members.map(item => item.box.x)), y = Math.min(...members.map(item => item.box.y));
      const right = Math.max(...members.map(item => item.box.x + item.box.w));
      const bottom = Math.max(...members.map(item => item.box.y + item.box.h));
      const cjk = members.some(item => /[぀-ヿ㐀-鿿가-힯]/u.test(item.text));
      const text = members.map(item => item.text).join(cjk ? '' : ' ').replace(/\s+/gu, ' ').trim();
      if (!isTranslatable(text)) continue;
      blocks.push({text, vertical, box: {x, y, w: right - x, h: bottom - y}, glyph: Math.round(members.reduce((sum, item) => sum + item.glyph, 0) / members.length)});
    }
    // Manga reading order: top to bottom in rows, right to left within a row.
    return blocks.sort((a, b) => {
      const sameRow = Math.abs(a.box.y - b.box.y) < Math.min(a.box.h, b.box.h) * 0.5;
      return sameRow ? (b.box.x - a.box.x) : (a.box.y - b.box.y);
    });
  }

  // ---------- manga: the speech bubble around a block of text ----------

  /**
   * Finds the speech bubble that contains a text box in an RGBA image (pixel coordinates).
   * Flood-fills the bubble's background colour outward from a ring just outside the text,
   * then fills the holes the glyphs leave, so the result covers the original lettering.
   * Returns {closed, color:[r,g,b], box, mask (Uint8Array, box.w*box.h, 1 = inside), text}
   * where text is the largest centred rectangle inside the bubble, or null when the
   * background around the text is not a flat colour (screentone, photos, gradients).
   */
  function findBubble(image, box, glyph) {
    const {width, height, data} = image;
    const g = Math.max(4, glyph || Math.min(box.w, box.h));
    const reach = Math.max(g * 3, Math.max(box.w, box.h) * 0.6);
    const rx = Math.max(0, Math.floor(box.x - reach)), ry = Math.max(0, Math.floor(box.y - reach));
    const rw = Math.min(width, Math.ceil(box.x + box.w + reach)) - rx, rh = Math.min(height, Math.ceil(box.y + box.h + reach)) - ry;
    if (rw < 4 || rh < 4) return null;
    const at = (x, y) => ((ry + y) * width + rx + x) * 4;
    // Colour of the ring just outside the text: the most common quantised colour.
    const ring = [], gap = Math.max(2, Math.round(g * 0.35));
    const bx0 = Math.round(box.x - rx - gap), by0 = Math.round(box.y - ry - gap), bx1 = Math.round(box.x - rx + box.w + gap), by1 = Math.round(box.y - ry + box.h + gap);
    const step = Math.max(1, Math.round(g / 6));
    for (let x = bx0; x <= bx1; x += step) ring.push([x, by0], [x, by1]);
    for (let y = by0; y <= by1; y += step) ring.push([bx0, y], [bx1, y]);
    const counts = new Map();
    const inRing = ring.filter(([x, y]) => x >= 0 && y >= 0 && x < rw && y < rh);
    for (const [x, y] of inRing) {
      const i = at(x, y), key = (data[i] >> 4) << 8 | (data[i + 1] >> 4) << 4 | (data[i + 2] >> 4);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    let best = -1, bestCount = 0;
    for (const [key, count] of counts) if (count > bestCount) { best = key; bestCount = count; }
    if (!inRing.length || bestCount < inRing.length * 0.55) return null;
    const close = i => {
      const r = data[i], gr = data[i + 1], b = data[i + 2];
      return Math.abs((r >> 4) - (best >> 8)) <= 1 && Math.abs((gr >> 4) - ((best >> 4) & 15)) <= 1 && Math.abs((b >> 4) - (best & 15)) <= 1;
    };
    const sum = [0, 0, 0]; let n = 0;
    for (const [x, y] of inRing) { const i = at(x, y); if (close(i)) { sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2]; n++; } }
    const color = sum.map(value => Math.round(value / Math.max(1, n)));
    // Flood the background colour from the ring and the text box.
    const fill = new Uint8Array(rw * rh), stack = [];
    const seed = (x, y) => { if (x >= 0 && y >= 0 && x < rw && y < rh && !fill[y * rw + x] && close(at(x, y))) { fill[y * rw + x] = 1; stack.push(y * rw + x); } };
    // Seed only between the glyphs, well inside the text box: lettering can run close to the
    // outline, so a ring around it may already lie outside the bubble.
    const ix0 = Math.round(box.x - rx + box.w * 0.15), ix1 = Math.round(box.x - rx + box.w * 0.85);
    const iy0 = Math.round(box.y - ry + box.h * 0.15), iy1 = Math.round(box.y - ry + box.h * 0.85);
    for (let y = Math.max(0, iy0); y <= Math.min(rh - 1, iy1); y += step) for (let x = Math.max(0, ix0); x <= Math.min(rw - 1, ix1); x += step) seed(x, y);
    if (!stack.length) for (const [x, y] of inRing) seed(x, y);
    let touches = 0;
    while (stack.length) {
      const p = stack.pop(), x = p % rw, y = (p - x) / rw;
      if (x === 0 || y === 0 || x === rw - 1 || y === rh - 1) touches++;
      seed(x + 1, y); seed(x - 1, y); seed(x, y + 1); seed(x, y - 1);
    }
    // A bubble is enclosed by its outline; a flood that runs out to the search edge is not.
    const closed = touches < (rw + rh) * 0.02;
    // Inside = everything the outside (reached through non-background pixels) cannot reach.
    const outside = new Uint8Array(rw * rh);
    const reachOut = (x, y) => { if (x >= 0 && y >= 0 && x < rw && y < rh && !outside[y * rw + x] && !fill[y * rw + x]) { outside[y * rw + x] = 1; stack.push(y * rw + x); } };
    if (closed) {
      for (let x = 0; x < rw; x++) { reachOut(x, 0); reachOut(x, rh - 1); }
      for (let y = 0; y < rh; y++) { reachOut(0, y); reachOut(rw - 1, y); }
      while (stack.length) { const p = stack.pop(), x = p % rw, y = (p - x) / rw; reachOut(x + 1, y); reachOut(x - 1, y); reachOut(x, y + 1); reachOut(x, y - 1); }
    }
    let minX = rw, minY = rh, maxX = -1, maxY = -1;
    // Glyphs that touch the outline join the outside through it, so the recognised text box
    // always counts as inside.
    const tx0 = Math.floor(box.x - rx), ty0 = Math.floor(box.y - ry), tx1 = Math.ceil(box.x - rx + box.w), ty1 = Math.ceil(box.y - ry + box.h);
    // Limited to the span the bubble's background covers on that row and column, so text
    // that runs past the bubble never cuts through its outline.
    const rowMin = new Int32Array(rh).fill(rw), rowMax = new Int32Array(rh).fill(-1), colMin = new Int32Array(rw).fill(rh), colMax = new Int32Array(rw).fill(-1);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) if (fill[y * rw + x]) {
      if (x < rowMin[y]) rowMin[y] = x; if (x > rowMax[y]) rowMax[y] = x; if (y < colMin[x]) colMin[x] = y; if (y > colMax[x]) colMax[x] = y;
    }
    const inText = (x, y) => x >= tx0 && x <= tx1 && y >= ty0 && y <= ty1 && x >= rowMin[y] && x <= rowMax[y] && y >= colMin[x] && y <= colMax[x];
    const inside = (x, y) => closed ? !outside[y * rw + x] || inText(x, y) : x >= bx0 && x <= bx1 && y >= by0 && y <= by1;
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) if (inside(x, y)) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    if (maxX < 0) return null;
    const w = maxX - minX + 1, h = maxY - minY + 1;
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = inside(x + minX, y + minY) ? 1 : 0;
    // Largest rectangle centred on the bubble's centre of mass that stays inside it.
    let cx = 0, cy = 0, area = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { cx += x; cy += y; area++; }
    cx /= area; cy /= area;
    const fits = (hw, hh) => {
      for (let k = 0; k <= 8; k++) {
        const fx = cx - hw + (2 * hw * k) / 8, fy = cy - hh + (2 * hh * k) / 8;
        for (const [x, y] of [[fx, cy - hh], [fx, cy + hh], [cx - hw, fy], [cx + hw, fy]]) {
          const ix = Math.round(x), iy = Math.round(y);
          if (ix < 0 || iy < 0 || ix >= w || iy >= h || !mask[iy * w + ix]) return false;
        }
      }
      return true;
    };
    let scale = 0.98;
    while (scale > 0.3 && !fits(w * scale / 2, h * scale / 2)) scale -= 0.04;
    const margin = Math.max(1, g * 0.15);
    const tw = Math.max(1, w * scale - margin * 2), th = Math.max(1, h * scale - margin * 2);
    return {closed, color, mask, box: {x: rx + minX, y: ry + minY, w, h},
      text: {x: rx + minX + cx - tw / 2, y: ry + minY + cy - th / 2, w: tw, h: th}};
  }

  // ---------- PDF: text items → paragraphs ----------

  /**
   * Groups pdf.js text items (already in viewport pixels: {str, x, y, w, h}) into lines and
   * paragraphs. Handles two-column pages by only joining lines that overlap horizontally.
   */
  function groupPdfItems(items) {
    const usable = (items || []).filter(item => item && String(item.str || '').trim() && item.h > 0);
    usable.sort((a, b) => (a.y - b.y) || (a.x - b.x));
    const lines = [];
    for (const item of usable) {
      const line = lines.find(candidate =>
        Math.abs(candidate.y + candidate.h / 2 - (item.y + item.h / 2)) < Math.min(candidate.h, item.h) * 0.5 &&
        item.x - (candidate.x + candidate.w) < item.h * 1.5 && item.x + item.w > candidate.x - item.h);
      if (line) {
        const cjk = /[぀-ヿ㐀-鿿]$/u.test(line.text) || /^[぀-ヿ㐀-鿿]/u.test(item.str);
        const gap = item.x - (line.x + line.w);
        line.text += (!cjk && gap > item.h * 0.15 && !line.text.endsWith(' ') ? ' ' : '') + item.str;
        const right = Math.max(line.x + line.w, item.x + item.w), bottom = Math.max(line.y + line.h, item.y + item.h);
        line.x = Math.min(line.x, item.x); line.y = Math.min(line.y, item.y);
        line.w = right - line.x; line.h = bottom - line.y;
      } else lines.push({text: item.str, x: item.x, y: item.y, w: item.w, h: item.h});
    }
    lines.sort((a, b) => (a.y - b.y) || (a.x - b.x));
    const blocks = [];
    for (const line of lines) {
      const block = blocks.findLast(candidate => {
        const overlap = Math.min(candidate.x + candidate.w, line.x + line.w) - Math.max(candidate.x, line.x);
        const gap = line.y - (candidate.y + candidate.h);
        return overlap > Math.min(candidate.w, line.w) * 0.5 && gap >= -line.h * 0.3 && gap < line.h * 0.9 &&
          Math.abs(candidate.lineHeight - line.h) < Math.max(candidate.lineHeight, line.h) * 0.3;
      });
      if (block) {
        const hyphen = /[A-Za-z]-$/u.test(block.text);
        const cjk = /[぀-ヿ㐀-鿿]$/u.test(block.text);
        block.text = hyphen ? block.text.slice(0, -1) + line.text : block.text + (cjk ? '' : ' ') + line.text;
        const right = Math.max(block.x + block.w, line.x + line.w), bottom = Math.max(block.y + block.h, line.y + line.h);
        block.x = Math.min(block.x, line.x); block.w = right - block.x; block.h = bottom - block.y;
        block.lines++;
      } else blocks.push({...line, lineHeight: line.h, lines: 1});
    }
    return blocks.map(block => ({text: block.text.replace(/\s+/gu, ' ').trim(), box: {x: block.x, y: block.y, w: block.w, h: block.h}, lineHeight: block.lineHeight, lines: block.lines}))
      .filter(block => isTranslatable(block.text));
  }

  /** Sends a reader translation. A replaced unpacked extension keeps running its old
   * service worker until it is reloaded; that worker has no reader listener, so the
   * port closes unanswered. Its general translate message still answers. */
  async function requestTranslation(runtime, message) {
    try { return await runtime.sendMessage({type: 'reader-translate', ...message}); }
    catch (error) {
      if (!/port closed before a response/iu.test(error?.message || '')) throw error;
      const {text, direction, priority} = message;
      return runtime.sendMessage({type: 'translate', text, direction, priority: priority === true});
    }
  }

  /** How long a page waits for its first translation before the pill says the engine is slow. */
  const SLOW_ENGINE_MS = 5000;
  /** The page pill's status line: a message key and its values. */
  function pageStatus({total = 0, done = 0, pending = 0, failed = 0, skipped = 0, scanned = true, startedAt = 0, error = ''} = {}, now = 0) {
    const values = {done, total};
    if (!scanned) return {key: '已收到，正在找要翻譯的文字…', values};
    if (!total) return {key: '這頁沒有找到要翻譯的文字。', values};
    if (pending) return {key: !done && now - startedAt >= SLOW_ENGINE_MS ? '翻譯中 {done}/{total}，等待翻譯引擎回應…' : '翻譯中 {done}/{total}', values};
    if (failed && error) return {key: '已翻譯 {done} 段（失敗原因：{error}）', values: {...values, error: String(error).replace(/\s+/gu, ' ').trim().slice(0, 80)}};
    // Translation is viewport first: blocks further down wait until they are scrolled into view.
    if (done + failed < total) return {key: '已翻譯 {done}/{total} 段，其餘捲動到時翻譯', values};
    if (done && skipped === done && !failed) return {key: '這頁已經是閱讀語言，沒有要翻譯的文字。', values};
    return {key: '已翻譯 {done} 段', values};
  }

  /**
   * Subtitle cleanup (idea from jammaru/sakutto, MIT): sound tags such as [Music] or ♪ are not
   * speech, and text-track cues carry HTML entities. Returns '' for a cue that is only a tag.
   */
  const SOUND_WORD = 'music|musical|instrumental|singing|laughter|laughing|applause|clapping|noise|inaudible|silence|背景音|音楽|拍手|笑い声|効果音|無音';
  const SOUND_TAG = new RegExp(`\\[\\s*(?:${SOUND_WORD})\\s*\\]|\\(\\s*(?:${SOUND_WORD})\\s*\\)|[♪♫♩]+`, 'giu');
  const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: ''};
  function cleanSubtitle(text) {
    const decoded = String(text || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/giu, (whole, name) => {
      if (name[0] === '#') {
        const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
      }
      return name.toLowerCase() in ENTITIES ? ENTITIES[name.toLowerCase()] : whole;
    });
    return decoded.replace(SOUND_TAG, ' ').split('\n').map(line => line.replace(/[ \t\u00a0]+/gu, ' ').trim()).filter(Boolean).join('\n');
  }

  root.VocaLumeReaderText = Object.freeze({
    cleanSubtitle, SUPPORTED, pageLanguage, detectLanguage, directionFor, isTranslatable, elementText, splitLongText, previousExcerpt, articleHeading, eligibleLead, articleAllowed, articleSense, refersBack, reportedAction, fluentProse: polishLinkedProse, articlePieces, joinArticle, lineBatch, acceptLines, safeLabel, safeShortBody, readerParts, readingTerms,
    matchingTerms, requestTranslation, pageStatus, SLOW_ENGINE_MS, parseTagged, stripTags, parseGlossary, formatGlossary, quadBox, groupOcrRegions, groupPdfItems, findBubble
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
