"""Offline isolated context ablation. Pin source, target, binary and KV. Only development examples."""
from probe import *
items=[
 ('ja','倉庫には春に発注したものが二つ置かれていた。','最初の荷物には、新しい部品が入っていた。','もう一つは、私が買ったものではなかった。'),
 ('ja','台所に箱が二つ残っていた。','先に開けた方は、兄が頼んだ物だった。','もう一つは、姉が選んだものではなかった。'),
 ('ja','展覧会には多くの作品が寄せられた。','最初に選ばれたのは大人の作品です。','次に選ばれたのは、子どもが作ったものではありません。'),
 ('ja','学校では毎年手作りの道具を使っている。','今年は先生が楽器を作った。','全員が作り方を習ったわけではない。'),
 ('ja','毎年港では朝市が開かれた。','以前は品物が先に届いた。','早く並んだからといって必ず買えたわけではなかった。'),
 ('ja','体育館で予約票を配っています。','整理券は全員に行き渡りました。','持っていても入れるとは限りません。'),
 ('ja','学校の図書館が先月から夜も開いています。','子どもも遅くまで本を読んでいます。','保護者の付き添いが必要なわけではありません。'),
 ('ja','大雨で電車の運行が止まった。','駅には数十人が残っていた。','翌日の夕方になっても電車は動かなかった。'),
 ('ja','川に新しい橋が架かった。','何人かはもう橋を渡った。','橋を利用したくない人もいる。'),
 ('ja','村では古い建物を直す計画が進んでいます。','直す場所はもう決まりました。','いつ始めるかはまだ決まっていません。'),
 ('ja','この遊園地では営業時間を延長した。','去年もやったことがある。','一度も苦情がなかったわけではない。'),
 ('ja','試合は大雨のため中止になった。','観客は試合を心待ちにしていた。','選手たちも残念でならなかった。'),
 ('ja','市が観光船を二隻買った。','先に買った方はすでにここを離れた。','もう一隻は、別の町から借りたものだった。'),
 ('ja','同じ形の椅子が二つ戻ってきた。','店に来た客が片方を引き取った。','残った方には、製造元の名前が刻まれていた。'),
 ('ja','駅には二種類の地図が用意してある。','左の方には、公園の入口が示してある。','右の方には、歩道の幅も記されていた。'),
 ('ja','家に封筒が二つ届いた。','家族は宛名を確認した。','先に届いた方には、書類が何も入っていなかった。'),
 ('ja','店内には旅行かばんが二つ残っていました。','店長はどちらにも気がつきませんでした。','小さい方には、古い絵本が入っていました。'),
 ('ja','先週から新しい職員が二人働いている。','事務所の隣に机が二つある。','先に来た方には、案内をお願いしました。'),
 ('en','Two flat packages arrived at the shop.','The first contained a dress.','The other was not the one my brother had ordered.'),
 ('en','They invited a number of local musicians.','The first rehearsals were held in June.','Not all of the performers were paid.'),
 ('en','The workshop can only repair two machines per day.','The owners pick them up in the afternoon.','Those who cannot come back can request delivery.'),
 ('en','The swimming pool opened in May.','Everyone with a ticket was allowed in.','No one had to sign up in advance.'),
 ('en','A new ticket office opened in town.','The shop is open in the daytime.','The clerk does not leave until the last train arrives.'),
 ('en','The new bridges have finally opened.','Traffic is starting to flow more smoothly.','None of the older bridges has been taken down yet.'),
]
def allitems():
 for i,d in enumerate(read(Q/'development-c.json')):
  p=d['paras']
  for k in ([4,5,6,8]if i==0 else[1,4,6,7,8]if i==1 else range(1,len(p))):
   yield (d['lang'],p[0],p[k-1],p[k])
 yield from items
def run(label):
 before=ready(2);start=now()
 assert sha(M)==modelsha and (X/'ui-packed/.ready').read_text()==sha(X/'ui-packed'/binfile)
 rows=[['題','語言','測試','原文','前文','譯文','首詞μs','耗時μs','最低間距','詞數']]
 with Decoder(label,root=X/'ui-packed',lanes=4)as model:
  for i,(lang,subject,near,s) in enumerate(allitems(),1):
   for opt,context,attr in [('無','',True),('鄰段',near,True),('起點',subject,True),('自動','',False),('自動鄰段',near,False)]:
    row=model.batch([direct.parts(s,lang,context,attr)])[0]
    assert row['status']=='done'
    rows.append([i,lang,opt,s,context,row['value'],row['first_us'],row['elapsed_us'],row['metrics'][5],row['pieces']])
   if i%10==0:print('Development',i,flush=True)
 tsv(Y/'開發'/(label+'.tsv'),rows)
 save(X/'runs'/(label+'-load.json'),dict(before=before,after=observe(),start=start,end=now()))
 print('Measured',len(rows)-1,flush=True)
if __name__=='__main__':run(sys.argv[1])
