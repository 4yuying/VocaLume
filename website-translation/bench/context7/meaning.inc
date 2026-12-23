
  // Align only a single declarative sentence. A second clause with a different
  // time or agent can make a local correction misleading. No edits to quotations.
  function englishProse(value, source) {
    if (source.length > 420 || !/^[A-Za-z][^.!?;:\n]*[.]$/u.test(source) ||
        !/^[^。？！；：\n]+。$/u.test(value) || /[「」『』“”"'‘’<>@#]/u.test(source + value)) return value;
    const one = re => (value.match(re) || []).length === 1;

    // Habitual used to + bare infinitive. Exclude passive purpose, adaptation,
    // reduced relatives, negative/questions and an already expressed past.
    const past = /^(?:(?:I|we|you|he|she|it|they|people|visitors|workers|residents|students|children|families|customers|volunteers)|(?:the|my|our|their|his|her|this|these|those|local|many|some) (?:[a-z]+ ){0,3}(?:[a-z]+s|school|office|station|store|shop|museum|library|market|team|staff|club|family|company|factory|group|council|service|centre|center|park|town|village|department|hotel|theatre|theater|hall|bus|train|boat|line|route)) used to (?:be|have|do|go|make|come|run|meet|start|end|open|close|work|play|live|collect|pay|use|stop|put|travel|leave|keep|sell|buy|bring|take|walk|get|offer|carry|deliver|return|move|receive|share|hold|visit|call|give|provide|wait|send|serve|spend|eat|drink|stay|drive|need|allow|grow|require|rely|build|practice|practise|watch|read|wear|host|place|write|teach|ride|own|look|attend|store|take)\b/iu;
    if (past.test(source) && !/\b(?:am|is|are|was|were|be|been|being|get|gets|got|getting|not|never|once|now|currently|still|today|tools?|devices?|materials?|machines?|methods?|systems?|techniques?|items?|instruments?|products?|parts?|which|that|who)\b.*\bused to\b|\b(?:now|currently|today|but|whereas|although|while)\b|,/iu.test(source) &&
        !/(?:以前|從前|之前|過去|曾|一度|當時|原本|原先|早先|早年|當年|以往|往常|向來|一直|那時|起初|習慣|用來|用於|被用|用途|現在|目前|如今|不再|將會|那年|當初|從來|向來|先前|原來|從那|昔日|往日|曾經|往昔)/u.test(value)) {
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
    // Physical delivery versus land, and photographic development versus cinema.
    if (/\bparcels?\b/iu.test(source) &&
        /\b(?:sign(?:s|ing|ed)? for|mail(?:ed|ing)?|postal|delivery|postage|packages?|couriers?|postman|recipient|shipp(?:ing|ed))\b/iu.test(source) &&
        !/\b(?:land|property|plot|real estate|deed|acres?|fields?|site|estate|farm)\b/iu.test(source) && one(/地塊/gu)) {
      value = value.replace('地塊', '包裹');
    }
    if (/\bdevelop(?:ed|s|ing)? (?:their |his |her |our |my |the |a |own |colour |color |camera |photographic ){0,3}film\b/iu.test(source) &&
        !/\b(?:studios?|movies?|cinema|scripts?|produc(?:er|tion)|directors?|feature|festival|documentary|film industry|story|project|video)\b/iu.test(source) &&
        one(/底片/gu)) {
      value = value.replace(/(?:製作|製備|開發)(?:了)?底片/u, s => s.includes('了') ? '沖洗了底片' : '沖洗底片');
    }
    if (/\b(?:twice|three times|four times) as (?:many|much|long)\b/iu.test(source) &&
        !/\b(?:ratio|multiple|factor|mathematics|maths)\b/iu.test(source)) {
      value = value.replace(/([兩二三四234]倍)數的(?=[\p{Script=Han}])/u, '$1的');
    }
    return value;
  }
