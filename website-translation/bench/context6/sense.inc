    // PFML3 permits a literal context followed by a separate glossary.
    // Only use the non-financial reading when a physical loan is explicit.
    if (sourceLanguage === 'ja' && !glossary?.length) {
      const scope = options.pageHeading + ' ' + text
      const loan = /貸し?出|借り|レンタル/u.test(scope)
      const item = /図書|書籍|絵本|機材|機器|楽器|器具|用具|備品|道具|制服|端末|自転車|貸出品|レンタカー|カメラ|タブレット|雨傘/u.test(scope)
      const excluded = /返済|融資|貸し?付|銀行|借入|借金|債務|ローン|利息|金利|代金|料金|現金|支払|お金|円|返金|預金|口座|費用|金銭|寄付|補助金|奨学金|保証金|つり銭|恩|お礼|[「」『』]/u.test(scope)
      if (loan && item && !excluded) {
        const matches = [...text.matchAll(/返却(?!日|期限|期日|窓口|箱|場所)|返す(?=とき|時|場合|必要|前|まで|こと|際)|返し(?=に行|に来|てくださ|てほし)/gu)]
        if (matches.length === 1 && /^(?:[はにへをもがでやと、。ら]|$)/u.test(text.slice(0, matches[0].index).slice(-1))) {
          terms.set(matches[0][0], '歸還')
        }
      }
    }
