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
