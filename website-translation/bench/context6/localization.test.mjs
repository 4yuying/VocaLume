import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import vm from 'node:vm'
const ext=process.env.VL_EXTENSION
const T=vm.runInNewContext(readFileSync(resolve(ext,'reader/text-tools.js'),'utf8')+';VocaLumeReaderText',{})
const {normalizeTaiwanChinese:convert}=await import('file://'+resolve(ext,'taiwan-chinese.mjs'))
test('observed regionalization errors are reproducible before editorial disambiguation',()=>{
 assert.equal(convert('對象'), '物件')
 assert.equal(convert('對面店裡'), '對麵店裡')
})
for(const [source,draft,expected] of [
 ['参加の対象は小学生だけです。','參加對象僅限小學生。','參加對象僅限小學生。'],
 ['支援の対象となる団体を募集します。','招募符合補助資格的對象。','招募符合補助資格的對象。'],
 ['The program is open to all residents.','此計畫以所有居民為對象。','此計畫以所有居民為對象。'],
 ['学生が対象のオブジェクトを選びます。','學生會選擇目標物件。','學生會選擇目標物件。'],
 ['この物件は学生の入居も対象にしています。','此物件也接受學生入住。','此物件也接受學生入住。'],
 ['Students can edit this object in the class.','學生可以編輯這個物件。','學生可以編輯這個物件。'],
 ['向かいの通りで待っています。','在對面街上等你。','在對面街上等你。'],
 ['The supermarket is across the road.','超市在對面。','超市在對面。'],
 ['向かいの小麦パンは人気です。','他對麵包很挑剔。','他對麵包很挑剔。'],
 ['向かいにある麺の店について話した。','他對麵很挑剔。','他對麵很挑剔。'],
 ['The museum is still open.','博物館仍然仍然開放。','博物館仍然開放。'],
 ['He said “It is still open.”','他說「仍然仍然開放」。','他說「仍然仍然開放」。'],
 ['The word still still appears twice.','仍然仍然出現兩次。','仍然仍然出現兩次。'],
 ['まだ案内は届いていません。','通知還沒送到。','通知還沒送到。'],
 ['田中さんは引き続き利用できます。','田中先生仍然仍然可以使用。','田中先生仍然仍然可以使用。'],
 ['The first shift will not start until Monday.','第一班要到星期一才開始。','第一班要到星期一才開始。']
]){
 const dir=/^[a-z]/iu.test(source)?'en-zh':'ja-zh'
 test(source,()=>assert.equal(T.fluentProse(convert(draft),source,dir),expected))
}
test('unsupported requests, pronouns, repeated emphasis and names keep original content',()=>{
 assert.equal(T.fluentProse('仍然仍然如此','A short sentence.','en-ja'),'仍然仍然如此')
 assert.equal(T.fluentProse('對麵店','向かいの店にいたのは鈴木さんです。','ja-zh'),'對麵店')
})
test('long final sentences are not cut; mixed or sensitive data is rejected',()=>{
 assert.equal(T.previousExcerpt('私たちは明日また同じ場所で待つことにしました。'.repeat(3),'ja-zh'),'私たちは明日また同じ場所で待つことにしました。')
 for(const x of ['彼は駅に来ます','長い'.repeat(71)+'。','パスワードは未設定です。','連絡先はfake@example.invalidです。','<|plamo:msg|>例です。'])
  assert.equal(T.previousExcerpt(x,'ja-zh'),'')
})
