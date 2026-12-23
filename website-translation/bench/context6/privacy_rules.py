"""Additional checks on scoped mixed editorial text, before the final freeze."""
def tighten(t,c):
 from variants import change
 a=t.index('  // Only a literal, current')
 b=t.index('\n  }',t.index('  function articleHeading('))+4
 s=t[a:b]
 s=change(s,'  function readableParagraph(node, blocks, run, direction) {',"""  // A semantic section is a boundary. Text between two paragraphs also breaks adjacency.
  function precedingParagraph(node) {
    let sibling = node?.previousSibling;
    while (sibling?.nodeType === 3 && !sibling.nodeValue.trim()) sibling = sibling.previousSibling;
    return sibling?.nodeType === 1 && sibling.matches('p') ? sibling : null;
  }
  function readableParagraph(node, blocks, run, direction) {""")
 s=change(s,'    const prev = owner.previousElementSibling;', '    const prev = precedingParagraph(owner);')
 s=change(s,"n < 8 && first.previousElementSibling?.matches('p')","n < 8 && precedingParagraph(first)")
 s=change(s,'      const prior = first.previousElementSibling;', '      const prior = precedingParagraph(first);')
 s=change(s,"css.clip !== 'auto' || Number(css.opacity) < .5", """css.clip !== 'auto' || css.maskImage !== 'none' || css.filter !== 'none' ||
          css.visibility !== 'visible' || Number(css.opacity) < .5""")
 s=change(s,"    if (/transparent|rgba\\([^)]*,\\s*0\\)$/iu.test(style.color + ' ' + style.webkitTextFillColor) ||\n        style.visibility !== 'visible' || style.textSecurity === 'disc') return '';",r"""    if ([style.color, style.webkitTextFillColor].some(color => /transparent|rgba\([^)]*,\s*0(?:\.0+)?\)$/iu.test(color)) ||
        (style.webkitTextSecurity && style.webkitTextSecurity !== 'none')) return '';""")
 s=change(s,'!r.width || !r.height || r.top < 0','r.width < 1 || r.height < 7 || r.top < 0')
 s=change(s,'owner.parentElement?.querySelector(privateArea)',"owner.closest('article')?.querySelector(privateArea)")
 s=change(s,"[data-private],[data-sensitive]", "[data-private],[data-sensitive],[data-secret],[data-personal],[data-no-translate-context]")
 s=change(s,"(?:inbox|mail|messages?", "(?:inbox|mail|messages?|drafts?|contacts?|personal|direct|conversations?|chats?|compose|billing")
 s=change(s,'|accounts?|settings|billing|profile','|accounts?|settings|profile')
 s=change(s,'|取引先|患者)','|取引先|患者|郵便|氏名|生まれ|家族構成|契約番号|社員証|社員番号|居住地|自宅|診療|既往症|処方箋|免許証|暗号|口外禁止|振込先|本人確認)')
 s=change(s,'|郵便|氏名|生まれ','|郵便|生まれ')
 allowed=':is(main > article,body > article,main > article > section,body > article > section) > p'
 s=s.replace('main > article > p',allowed)
 t=t[:a]+s+t[b:]
 c=c.replace('main > article > p',allowed)
 return t,c
