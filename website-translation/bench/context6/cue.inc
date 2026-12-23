    if (refersBack(current)) return excerpt;
    if (/(?:以前|以降|以後|以来|それから|直前|直後|その後|それまで|当時|[「」『』])/u.test(current)) return '';
    // A discourse cue or a repeated content word in neighbouring paragraphs.
    if (/^(?:そこ(?:で|から|に|は)|一方(?:で)?、|ただ(?:し)?、|その(?:ため|結果|うち)|それ(?:で|に|でも|だけ|には)|こうした|これ(?:を|で|に|ら)|この(?:ため|よう)|前者|後者|両者|同じ|彼(?:ら|女)?[はがをも]|ところが|しかし|なお、)/u.test(current)) return excerpt;
    if ((excerpt.match(/[\p{Script=Han}]{2,}|[\p{Script=Katakana}ー]{3,}/gu) || [])
          .some(word => current.includes(word))) return excerpt;
    return '';
