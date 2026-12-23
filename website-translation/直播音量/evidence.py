from pathlib import Path
import json,hashlib,shutil
lab=Path('/Volumes/VLWeb471/study6')
here=Path(__file__).resolve().parent
ev=here/'驗證'
ev.mkdir(exist_ok=True)
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
t=(lab/'logs/volume-src-1.log').read_text()
assert all('ℹ '+x in t for x in ['tests 508','pass 507','fail 0','skipped 1'])
(ev/'擴充測試.txt').write_text('\n'.join(l for l in t.splitlines() if l.startswith(('✔','﹣','ℹ','✖'))))
table=['套件\t操作後顯示（%）\t播放 RMS\t辨識輸入 RMS\t振幅比\t音訊框']
for n,log in [('macOS','preview-browser-1'),('Windows','preview-windows-1')]:
 lines=(lab/'logs'/(log+'.log')).read_text().splitlines()
 assert lines[-1].startswith('OK ')
 f=Path(lines[-1].split()[-1])
 assert f.is_relative_to(lab/'tmp')
 j=json.loads((f/'results.json').read_text())
 assert not j['errors'] and not j['blocked']
 for z in j['results']:table.append(n+'\t'+str(z['requested'])+'\t'+'\t'.join(f"{z[k]:.5f}" for k in ['playback','recognition','relative'])+'\t'+str(z['frames']))
 shutil.copyfile(f/'results.json',ev/(n+'-chromium.json'))
 if n=='macOS':shutil.copyfile(f/'popup.png',ev/'分頁音量.png')
(ev/'振幅對照.tsv').write_text('\n'.join(table)+'\n')
print(len(table)-1)
