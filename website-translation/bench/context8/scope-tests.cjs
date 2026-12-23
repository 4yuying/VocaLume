// Synthetic privacy examples. No browser, network, user settings or credentials.
'use strict'
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const source=fs.readFileSync(path.join(process.argv[2],'extension','reader','content.js'),'utf8')
const cut=source.indexOf('  const restrictedText = ')
const end=source.indexOf('  function automaticPageAllowed',cut)
assert.ok(cut>0&&end>cut)
const body=source.slice(cut,end)
const test=vm.runInNewContext('(()=>{'+body+';return {privateText,concealedText}})()',Object.create(null))
const secret=[
 'ワンタイムコードは１２３４５６です。','パスコードは一二三四五六です。','お客様の確認番号：合成例です。',
 'ログイン認証番号は２３４５６７です。','このセキュリティコードは：合成例です。','復旧コード：DEMO-123。',
 '一次性驗證碼為１２３４５６。','您的验证码为１２３４５６。','以下是動態密碼：合成例。','登入密碼：這是合成示例。',
 'Temporary PIN: 123456','Your verification number is １２３４０９.', 'Verification co\u200bde is 123456.',
 'The OTP is １２３４５６.','Your one-time code is a placeholder.','CVC: 123','a＠example．invalid',
 'A synthetic number: １１１１ １１１１ １１１１ １１１１','A synthetic number: ١١١١ ١١١١ ١١١١ ١١١١',
 'This is a made up pass\u2060word: example.', 'Ｙｏｕｒ　ＰＩＮ：１２３４５６', 'Access code=example.'
]
const publicText=[
 'The weekly meeting is at seven.', 'The safety pin held the strap in place.',
 'You can change the PIN on this screen.', 'Why do some sites request a verification code?',
 'On 2026-03-17 the office extended its hours.', 'Send a message at noon.',
 'The town uses a single postal code.', '不需要輸入任何資料。', '色彩にはさまざまな意味がある。',
 'このバスは毎朝７時に出発する。','誕生日のお祝いに花を送りました。','詳しい住所は公式サイトで確認できる。',
 '請從右側進入。','設定画面を開くにはここを押します。','The pin is made of steel.',
 'ワンタイムコードは発行されません。','パスコードは六桁の数字です。','請勿與其他人分享動態密碼。'
]
for (const text of secret) assert.equal(test.privateText(text),true,text)
for (const text of publicText) assert.equal(test.privateText(text),false,text)
const el={childNodes:[{nodeType:3,nodeValue:'A readable sentence.'}]}
const style={opacity:'1',filter:'none',display:'block',clip:'auto',clipPath:'none',overflow:'visible',width:'210px',height:'48px',fontSize:'16px',color:'rgb(0, 0, 0)',webkitTextFillColor:'rgb(0, 0, 0)'}
const hidden=[
 {opacity:'0.001'}, {clipPath:'inset(50%)'}, {clip:'rect(0px, 0px, 0px, 0px)'},
 {color:'color(srgb 1 1 1 / 0)'},{webkitTextFillColor:'rgba(255, 255, 255, 0)'},
 {filter:'opacity(0)'}, {fontSize:'0px'}, {width:'1px',height:'1px',overflow:'hidden'}
]
const visible=[
 {},{color:'rgb(255, 0, 0)'},{color:'rgb(0, 255, 0)'},{color:'rgba(255, 255, 0, 0.7)'},
 {opacity:'0.75'}, {filter:'opacity(0.99)'},{height:'80px',overflow:'hidden'},{clipPath:'inset(0%)'},
 {color:'color(display-p3 0 0 0 / 0.9)'}
]
for(const css of hidden)assert.equal(test.concealedText(el,{...style,...css}),true,JSON.stringify(css))
for(const css of visible)assert.equal(test.concealedText(el,{...style,...css}),false,JSON.stringify(css))
assert.equal(test.concealedText({childNodes:[{nodeType:1}]},{...style,fontSize:'0px'}),false)
console.log('Passed',secret.length+publicText.length+hidden.length+visible.length+1,'scope checks')
