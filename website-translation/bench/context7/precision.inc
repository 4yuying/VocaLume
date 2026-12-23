  // The Taiwan dictionary also sees technical uses of "set". Disambiguate only
  // an explicitly physical object. Leave its price, time and settings unchanged.
  function physicalTerms(value, source, direction) {
    if (!/(?:設定|對映|資料夾|佔地|店主|屋主|製作|開發|製備)/u.test(value) ||
        /(?:価格|料金|日付|上限|定員|時間帯|時間を設定|設定|予約|プログラム|端末|アプリ|ネット|制度|システム|環境|接続|ソフト|\b(?:set(?:ting)?s?|configur\w*|capacity|prices?|times?|costs?|schedule|rules?|standards?|budgets?|limits?|accounts?|parameters?|system|new hours|targets?|dates?|requirements?|website|software|online|digital|app|devices?|virtual)\b)/iu.test(source)) return value;
    if ((direction === 'ja-zh' && /(?:設(?:け|置|立)|整備|新設|開設)/u.test(source)) ||
        (direction === 'en-zh' && /\b(?:space|room|instal{1,2}(?:led|lation|ling)?|provide|add|open|build|erect|establish|place|put|create)\b/iu.test(source))) {
      value = value.replace(/設定(?=(?:了|一[座個間條處]|新[的增]?|第[一二三四五六七八九十0-9]+[座個間處條]?|公用|臨時|專用|公共|免費|大型|小型){0,3}(?:腳踏車|自行車|單車|汽車|機車)?(?:櫃檯|站點|車站|站牌|停車場|停放[處場區]|公園|廁所|圖書館|博物館|醫院|診所|座椅|休息[區站]|路標|指示牌|告示牌|標誌|看臺|帳篷|收費站|窗口|圍欄|長椅|電梯|入口|出口|通道|售票[處亭窗]|辦公室|服務[站臺台處]|飲水機|閱讀[室區])(?=[。，、；或及和與等]|$))/gu, '設置');
    }
    if (direction === 'en-zh' && /\bdevelop(?:ed|s|ing)? (?:their |his |her |our |my |the |a |own |colour |color |camera |photographic ){0,3}film\b/iu.test(source) &&
        !/\b(?:studios?|movies?|cinema|scripts?|produc(?:er|tion)|directors?|feature|festival|documentary|film industry|story|project|video|chemical|coatings?)\b/iu.test(source) &&
        (value.match(/底片/gu)||[]).length===1) {
      value = value.replace(/(?:製作|製備|開發)(了)?底片/u, '沖洗$1底片');
    }
    return value;
  }
