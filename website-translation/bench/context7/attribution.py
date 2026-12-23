"""Contrast nominal modifiers, beneficiaries and overt agents in fresh development sentences.
No browser injection. Alternatives are for diagnosis, not fed to the real extension."""
from probe import *
# Keep all originals and all candidate outputs. Includes matrix and embedded subjects.
cases=[
 ('先生','書いた','詩','読んでくれました'),
 ('店長','作った','模型','見せてくれた'),
 ('加藤さん','描いた','絵','送ってくれました'),
 ('松井さん','編んだ','マフラー','届けてくれた'),
 ('山本さん','作った','お弁当','持ってきてくれました'),
 ('姉','撮った','動画','見せてくれました'),
 ('船長','選んだ','曲','かけてくれた'),
 ('学生','書いた','記事','送ってくれました'),
 ('井上さん','撮影した','映像','持ってきてくれた'),
 ('工場長','書いた','図面','見せに来てくれました'),
 ('妹','編んだ','帽子','送ってくれた'),
 ('中野さん','撮った','集合写真','見せてくれました'),
 ('村長','選んだ','品物','渡してくれた'),
 ('林さん','まとめた','記録','送ってくれます'),
 ('店員','見つけた','財布','届けてくれた'),
 ('池田さん','縫った','服','届けに来てくれた'),
 ('先生','直した','原稿','返してくれた'),
 ('友達','作った','動画','見せに来てくれた')]
def forms(who,v,obj,action):
 return [
 ('原文',f'{who}が{v}{obj}を{action}。'),
 ('主語停頓',f'{who}が、{v}{obj}を{action}。'),
 ('主題',f'{who}は{v}{obj}を{action}。'),
 ('明示作者',f'{who}が自分で{v}{obj}を{action}。'),
 ('反例第一人稱',f'{who}が私の{v}{obj}を{action}。'),
 ('反例第二角色',f'{who}が同僚の{v}{obj}を{action}。')]
def run(label):
 assert sha(M)==modelsha and (X/'ui-packed/.ready').read_text()==sha(X/'ui-packed'/binfile)
 before=ready(2);start=now()
 rows=[['題','改動','原文','結果','最低間距','耗時μs']]
 with Decoder(label,root=X/'ui-packed',lanes=4)as m:
  for i,case in enumerate(cases):
   for which,text in forms(*case):
    data=m.batch([direct.parts(text,'ja')])[0]
    assert data['status']=='done'
    rows.append([i+1,which,text,data['value'],data['metrics'][5],data['elapsed_us']])
 tsv(Y/'開發'/(label+'.tsv'),rows)
 save(X/'runs'/(label+'-load.json'),dict(before=before,after=observe(),start=start,end=now()))
 print('Measured',len(rows)-1,flush=True)
if __name__=='__main__':run(sys.argv[1])
