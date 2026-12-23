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
