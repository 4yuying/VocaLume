"""Use the original speed scenario with the read-only numeric trace and the checked installed copy."""
import subprocess,hashlib,os,sys,time,json,re
from pathlib import Path
D=Path(__file__).resolve().parents[1]
W=Path('/Volumes/VLWeb471')
os.chdir(D/'bench')
s=Path('dispatch-trace.mjs').read_text()
assert hashlib.sha256(s.encode()).hexdigest()==(D/'validation/首段診斷-雜湊.txt').read_text().split()[0]
a=s.index('  for(const long of [false,true])')
b=s.index('  report.starts=',a)
panel=len(sys.argv)==3 and sys.argv[1]=='panel'
if panel:
 sys.argv.pop(1)
 b=s.index(' }finally{',s.index('  report.ok=Number(',b))
 s=s[:a]+Path('installed-popup.inc').read_text()+s[b:]
 s=s.replace('if(/Model loaded .*decoder=direct/.test(line))out.direct=1',"""if(/Model loaded .*decoder=direct/.test(line))out.direct=1
   if(!out.phase)out.phase=[]
   if(line.includes('Model phase init '))out.phase.push([now(),1])
   if(line.includes('Model phase ready '))out.phase.push([now(),2])""")
else:
 s=s[:a]+Path('installed-flow.inc').read_text()+s[b:]
s=s.replace("binary.startsWith('/Volumes/')&&binary.endsWith('/VocaLume.app/Contents/MacOS/VocaLume')","binary===fs.realpathSync(join(process.env.D,'../介面設計/交付/建置10/VocaLume.app/Contents/MacOS/VocaLume'))")
s=s.replace('t.frames=Date.now()', 't.frames=Date.now();t.atFrame=window.__vlVisible()')
s=s.replace('length<64','length<256').replace('let app,browser,aborted=false','let app,browser,sampleTimer,aborted=false')
s=s.replace('  await close();clearTimeout(watchdog)','  clearInterval(sampleTimer);await close();clearTimeout(watchdog)')
s=s.replace('},85000)','},135000)').replace('},97000)','},150000)').replace('timeout:18000','timeout:33000').replace('timeout:16000','timeout:29000')
s=s.replace('timeout:9000','timeout:18000')
if len(sys.argv)==2 and sys.argv[1].isnumeric() and int(sys.argv[1])>=3:
 s=s.replace("browser.waitForEvent('serviceworker',{timeout:18000})","browser.waitForEvent('serviceworker',{timeout:65000})").replace('},135000)','},165000)').replace('},150000)','},180000)')
s=s.replace(" run().catch(()=>{process.exitCode=1})", """ run().catch(err=>{
 const loc=String(err?.stack||'').match(/(?:\\[eval\\d*\\]|\/bench\/[^:\\n]+):(\\d+):\\d+/)
 process.stdout.write(JSON.stringify([Number(loc?.[1]||0),+String(err?.name).includes('Timeout'),+String(err?.name).includes('Assertion')]))
 process.exitCode=1
})""")
s=s.replace('  await close();clearTimeout(watchdog);clearTimeout(stop)','  await close();clearTimeout(watchdog);clearTimeout(stop)')
if sys.argv[1:]==['check']:
 subprocess.run(['node','--input-type=module','--check'],input=s,text=True,check=True)
 print('Verified trace source and parsed the full-flow variant offline.')
 sys.exit()
assert len(sys.argv)==2 and re.fullmatch(r'[0-9]{2}',sys.argv[1]) and __debug__
assert Path(os.environ['D'])==D and Path(os.environ['W'])==W and Path(os.environ['TMPDIR'])==W/'tmp'
assert os.environ['VL_DIAG_ASAR_SHA']=='d44ac628283f0e147369a73782f06ed39538a5463caeca4e7eae4829dddf691a'
assert os.environ['VL_DIAG_ZIP_SHA']=='915381ecad4c326f49cf92e73952f1ef172625186d369b9a0b30683c9049cf0b'
assert os.environ['VL_DIAGNOSTIC']=='isolated'
assert Path(os.environ['VL_APP_BIN']).resolve()==(D/'../介面設計/交付/建置10/VocaLume.app/Contents/MacOS/VocaLume').resolve()
base=D/'validation/安裝副本時序';base.mkdir(exist_ok=True)
target=base/(sys.argv[1]+'.json')
assert not target.exists()
rx=re.compile(r'/VocaLume$|plamo-(?:metal|page)$|/haas-ja/speech$|llama-(?:cli|server)$|worker-pairs|qemu|virtualmachine|Virtualization|ollama_runner|MLX.*[Tt]ranslate',re.I)
good=0
while good<3:
 lines=subprocess.check_output(['/bin/ps','-A','-o','pcpu=,comm='],text=True,errors='replace').splitlines()
 occupied=sum(bool(rx.search(r))for r in lines)
 cpu=round(sum(float(r.split(None,1)[0])for r in lines if r.strip()))
 pressure=int(subprocess.check_output(['/usr/sbin/sysctl','-n','kern.memorystatus_vm_pressure_level']))
 if occupied or cpu>650 or pressure!=1:good=0
 else:good+=1
 if good<3:time.sleep(4)
before=set((W/'tmp').glob('dispatch-*.location'))
env=dict(os.environ)
for k in ['VL_PAGE_PAIR','NODE_OPTIONS','DEBUG','PWDEBUG']:env.pop(k,None)
print('資源檢查通過',flush=True)
p=subprocess.run(['node','--input-type=module','-','run'],input=s,env=env,text=True,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
after=set((W/'tmp').glob('dispatch-*.location'))-before
data={'exit':p.returncode,'fault':[]}
if re.fullmatch(r'\[\d+,\d+,\d+\]',p.stdout):data['fault']=json.loads(p.stdout)
if len(after)==1:
 loc=Path(after.pop().read_text())
 assert loc.parent==W/'tmp' and loc.name.startswith('vl-port-')
 if (loc/'timing.json').exists():data.update(json.loads((loc/'timing.json').read_text()))
with target.open('x') as f:json.dump(data,f,indent=1)
print('狀態',data.get('stage'),data.get('ok'),data['exit'],data['fault'])
print('路徑紀錄',data.get('flow',[]))
if data.get('passes'):print('時序',data['passes'][-1].get('summary',{}))
