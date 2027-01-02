import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {claimMacCapture} from '../desktop/capture-lease.mjs';

const {installMac}=createRequire(import.meta.url)('../desktop/install-mac.cjs');

// Override the interpreter on Windows, where python3 may be a Store alias.
const python = process.env.VOCALUME_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

test('native installer preserves the existing browser origins for inference and language sync',async()=>{
 const home=await mkdtemp(join(tmpdir(),'jtl-install-'));
 const folder=join(home,'Library/Application Support/Google/Chrome/NativeMessagingHosts');
 await mkdir(folder,{recursive:true});
 const target=join(folder,'org.jtl.companion.json');
 const oldId='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',nextId='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
 await writeFile(target,JSON.stringify({allowed_origins:[`chrome-extension://${oldId}/`]}));
 const result=spawnSync(python,['extension/desktop/install.py','--extension-id',nextId],{cwd:process.cwd(),env:{...process.env,HOME:home,USERPROFILE:home},encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 const manifest=JSON.parse(await readFile(target,'utf8'));
 assert.deepEqual(manifest.allowed_origins,[`chrome-extension://${oldId}/`,`chrome-extension://${nextId}/`]);
 const language=JSON.parse(await readFile(join(folder,'org.jtl.ui_language.json'),'utf8'));
 assert.equal(language.name,'org.jtl.ui_language');
 assert.deepEqual(language.allowed_origins,manifest.allowed_origins);
 assert.match(await readFile(language.path,'utf8'),/relay\.py['"]? --ui-language\n$/);
 await rm(home,{recursive:true,force:true});
});

test('the native language helper does not start a closed desktop app',async()=>{
 const home=await mkdtemp(join(tmpdir(),'jtl-language-'));
 try {
  const result=spawnSync(python,['extension/desktop/relay.py','--ui-language'],{
   cwd:process.cwd(),env:{...process.env,HOME:home,USERPROFILE:home},encoding:'utf8',timeout:5000
  });
  assert.equal(result.error,undefined);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/VocaLume language connection is unavailable/);
 } finally { await rm(home,{recursive:true,force:true}); }
});

test('relay imports without the optional OpenCC package',()=>{
 const code="import importlib.util; s=importlib.util.spec_from_file_location('relay','extension/desktop/relay.py'); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); assert m.OpenCC is None";
 const result=spawnSync(python,['-I','-c',code],{cwd:process.cwd(),encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
});

test('relay keeps compact audio frames and safely normalizes multiline or Unicode frames', () => {
 const code = String.raw`import importlib.util, json
spec=importlib.util.spec_from_file_location('relay','extension/desktop/relay.py')
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
raw=b'{"id":7,"op":"decode","audio":"zMzMPQ==","segment":"1:2"}'
assert m.desktop_frame(json.loads(raw), raw) == raw + b'\n'
for payload in (b'{\n"id":7,"op":"decode"}', '{"id":7,"op":"decode","segment":"日本語"}'.encode()):
 frame=m.desktop_frame(json.loads(payload), payload)
 assert frame.count(b'\n') == 1 and frame.isascii() and json.loads(frame) == json.loads(payload)
`;
 const result = spawnSync(python, ['-I', '-c', code], {cwd: process.cwd(), encoding: 'utf8'});
 assert.equal(result.status, 0, result.stderr);
});

test('relay finds VocaLume after an obsolete registered application was deleted',()=>{
 const code=`import importlib.util, tempfile, pathlib, json
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('relay','extension/desktop/relay.py'); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
with tempfile.TemporaryDirectory() as root:
 m.SUPPORT=pathlib.Path(root)
 (m.SUPPORT/'app.json').write_text(json.dumps({'executable':'/missing/Old.app/Contents/MacOS/Old'}))
 with patch.object(pathlib.Path,'is_file',autospec=True,side_effect=lambda path: path.as_posix()=='/Applications/VocaLume.app/Contents/MacOS/VocaLume'):
  assert pathlib.Path(m.app_executable()).as_posix()=='/Applications/VocaLume.app/Contents/MacOS/VocaLume'
`;
 const result=spawnSync(python,['-c',code],{cwd:process.cwd(),encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
});

test('an unavailable external Whisper cache falls back without changing its link',async()=>{
 const root=await mkdtemp(join(tmpdir(),'vocalume-cache-link-'));
 await writeFile(join(root,'not-a-directory'),'blocked');
 // NTFS junctions exercise the same unavailable external-directory case without
 // requiring Developer Mode or elevated symbolic-link privileges on Windows.
 await symlink(join(root,'not-a-directory','cache'),join(root,'external-link'),process.platform==='win32'?'junction':'dir');
 const code=`import ast, os, pathlib, sys, tempfile
from pathlib import Path
source=ast.parse(pathlib.Path('desktop-app/resources/mlx-whisper-bridge.py').read_text(encoding='utf-8'))
function=next(node for node in source.body if isinstance(node,ast.FunctionDef) and node.name=='configure_model_cache')
exec(compile(ast.Module(body=[function],type_ignores=[]),'cache','exec'))
root=sys.argv[1]
if True:
 os.environ['HF_HOME']=root+'/external-link'
 os.environ.pop('HF_HUB_CACHE',None);os.environ.pop('HUGGINGFACE_HUB_CACHE',None)
 link=pathlib.Path(os.environ['HF_HOME']);before=link.lstat()
 old=pathlib.Path.home
 pathlib.Path.home=classmethod(lambda cls:pathlib.Path(root))
 try:
  result=configure_model_cache()
  assert result.is_dir() and 'vocalume' in str(result).lower()
  assert os.path.lexists(link)
  after=link.lstat()
  assert before.st_ino==after.st_ino
  assert getattr(before,'st_reparse_tag',None)==getattr(after,'st_reparse_tag',None)
  if sys.platform!='win32':assert link.is_symlink()
 finally:pathlib.Path.home=old
`;
 try {
  const result=spawnSync(python,['-I','-c',code,root],{cwd:process.cwd(),encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
 } finally {await rm(root,{recursive:true,force:true});}
});

test('Mac registration uses the installed App, supports custom names and preserves valid origins',async()=>{
 const root=await mkdtemp(join(tmpdir(),"vocalume-mac-install-'"));
 try{
  const contents=join(root,'VocaLume (test).app','Contents');
  const appDir=join(contents,'MacOS'),helpers=join(contents,'Resources','bridge-scripts','bin');
  await mkdir(appDir,{recursive:true});await mkdir(helpers,{recursive:true});
  const app=join(appDir,'VocaLume');
  await writeFile(app,'fixture',{mode:0o700});
  const extensionId='a'.repeat(32),secondId='b'.repeat(32);
  assert.throws(()=>installMac({extensionId,app,home:root}),/matching VocaLume Mac App/);
  await writeFile(join(helpers,'capture-claim-helper'),'fixture',{mode:0o700});
  const launcher=installMac({extensionId,app,home:root});
  assert.equal(installMac({extensionId:secondId,app,home:root}),launcher);
  const script=await readFile(launcher,'utf8');
  assert.match(script,/ELECTRON_RUN_AS_NODE=1 "\$executable"/);
  assert.match(script,/native-host\.cjs/);
  for(const browser of ['Google/Chrome','Google/ChromeForTesting','Microsoft Edge','com.operasoftware.OperaGX']){
   const file=join(root,'Library/Application Support',browser,'NativeMessagingHosts','org.jtl.companion.json');
   const manifest=JSON.parse(await readFile(file,'utf8'));
   assert.equal(manifest.name,'org.jtl.companion');
   assert.equal(manifest.type,'stdio');
   assert.equal(manifest.path,launcher);
   assert.deepEqual(manifest.allowed_origins,[`chrome-extension://${extensionId}/`,`chrome-extension://${secondId}/`]);
   const language=JSON.parse(await readFile(join(dirname(file),'org.jtl.ui_language.json'),'utf8'));
   assert.equal(language.name,'org.jtl.ui_language');
   assert.equal(language.type,'stdio');
   assert.equal(language.path,join(dirname(launcher),'launch-native-language'));
   assert.deepEqual(language.allowed_origins,manifest.allowed_origins);
   assert.match(await readFile(language.path,'utf8'),/--ui-language/);

  }

  // A broken registration in the last browser must not replace the first browser's
  // working configuration or redirect a shared launcher to a different version.
  const support=join(root,'Library/Application Support');
  const first=join(support,'Google/Chrome/NativeMessagingHosts/org.jtl.companion.json');
  const last=join(support,'com.operasoftware.OperaGX/NativeMessagingHosts');
  const language=join(last,'org.jtl.ui_language.json');
  const pointer=join(support,'JapaneseLiveCaption/app-executable');
  const saved=await readFile(first,'utf8'),newId='c'.repeat(32);
  await writeFile(pointer,'previous version\n');
  for(const invalid of ['{','null','{"allowed_origins":null}','{"name":"org.jtl.companion","allowed_origins":[]}']){
   await writeFile(language,invalid);
   assert.throws(()=>installMac({extensionId:newId,app,home:root}),/repair.*org\.jtl\.ui_language/);
   assert.equal(await readFile(first,'utf8'),saved);
   assert.equal(await readFile(pointer,'utf8'),'previous version\n');
   assert.equal(await readFile(language,'utf8'),invalid);
  }

  const origin=id=>'chrome-extension://'+id+'/';
  const languageOnly=origin('d'.repeat(32));
  await writeFile(language,'\uFEFF'+JSON.stringify({allowed_origins:[languageOnly,'*',null,languageOnly]}));
  installMac({extensionId:newId,app,home:root});
  assert.deepEqual(JSON.parse(await readFile(language,'utf8')).allowed_origins,[origin(newId),languageOnly]);
  const companion=join(last,'org.jtl.companion.json');
  assert.deepEqual(JSON.parse(await readFile(companion,'utf8')).allowed_origins,[extensionId,secondId,newId].map(origin));
  assert.deepEqual(JSON.parse(await readFile(first,'utf8')).allowed_origins,[extensionId,secondId,newId].map(origin));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('Mac registration only cleans its own temporary file after a partial write',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {posix}=await import('node:path');
 const source=await readFile(new URL('../desktop/install-mac.cjs',import.meta.url),'utf8');
 const support='/mock/Library/Application Support';
 const original=JSON.stringify({allowed_origins:[]});
 for(const path of ['JapaneseLiveCaption/app-executable','Microsoft Edge/NativeMessagingHosts/org.jtl.ui_language.json']){
  const target=posix.join(support,path),temp=target+'.uuid';
  for(const phase of ['partial','collision','replaced','close']){
   const files=new Map([[target,original]]),removed=[];
   let pending,open=false,foreign=false;
   if(phase==='collision')files.set(temp,'other');
   const fail=code=>{throw Object.assign(new Error(code),{code});};
   const fs={
    constants:{X_OK:1},accessSync(){},mkdirSync(){},chmodSync(){},
    readFileSync(key){
     if(key.startsWith('/code/'))return 'fixture';
     if(!files.has(key))fail('ENOENT');
     return files.get(key);
    },
    openSync(key,flag){
     assert.equal(flag,'wx');assert.equal(open,false);
     if(files.has(key))fail('EEXIST');
     pending=key;open=true;files.set(key,'');return 9;
    },
    fstatSync(fd){assert.equal(fd,9);return {dev:1n,ino:2n};},
    lstatSync(key){assert.equal(key,pending);return {dev:1n,ino:foreign?3n:2n};},
    writeFileSync(fd,value){
     assert.equal(fd,9);assert.equal(open,true);
     if(pending===temp&&phase==='partial'){files.set(temp,'part');fail('ENOSPC');}
     files.set(pending,value);
     if(pending===temp&&phase==='replaced'){foreign=true;files.set(temp,'other');}
    },
    closeSync(fd){
     assert.equal(fd,9);assert.equal(open,true);open=false;
     if(pending===temp&&phase==='close')fail('EIO');
    },
    renameSync(a,b){files.set(b,files.get(a));files.delete(a);},
    unlinkSync(key){removed.push(key);files.delete(key);}
   };
   const deps={'node:fs':fs,'node:path':posix,'node:os':{},'node:crypto':{randomUUID:()=>'uuid'}};
   const module={exports:{}};
   runInNewContext(source,{module,require:key=>deps[key],__dirname:'/code'});
   const register=()=>module.exports.installMac({extensionId:'a'.repeat(32),app:'/mock/Test.app/Contents/MacOS/Test',home:'/mock'});
   const errors={partial:{code:'ENOSPC'},collision:{code:'EEXIST'},replaced:/temporary file changed/,close:{code:'EIO'}};
   assert.throws(register,errors[phase]);
   const keep=phase==='collision'||phase==='replaced';
   assert.equal(open,false);assert.equal(files.get(target),original);
   assert.equal(files.get(temp),keep?'other':undefined);
   assert.deepEqual(removed,keep?[]:[temp]);
  }
 }
});

test('Mac registration keeps intervening grants, honours revocations and stops on a late conflict',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {posix}=await import('node:path');
 const source=await readFile(new URL('../desktop/install-mac.cjs',import.meta.url),'utf8');
 const chrome='/private/test/Library/Application Support/Google/Chrome/NativeMessagingHosts/org.jtl.companion.json';
 const origin=id=>'chrome-extension://'+id.repeat(32)+'/';
 const json=ids=>JSON.stringify({allowed_origins:ids.map(origin)});
 const last='/private/test/Library/Application Support/com.operasoftware.OperaGX/NativeMessagingHosts/org.jtl.ui_language.json';
 for(const phase of ['early','late','broken','io']){
  const late=phase==='late';
  const files=new Map([[chrome,json(['a'])]]);
  let id=0,changed=false;
  const fs={
   constants:{X_OK:1},accessSync(){},mkdirSync(){},chmodSync(){},
   // Use the path as a handle in this model. Only the registration changes.
   openSync(key,flag){assert.equal(flag,'wx');return key;},closeSync(){},
   fstatSync(){return {dev:1n,ino:2n};},lstatSync(){return {dev:1n,ino:2n};},
   readFileSync(key){
    if(key.startsWith('/code/'))return 'fixture';
    if(!files.has(key))throw Object.assign(new Error('missing'),{code:'ENOENT'});
    return files.get(key);
   },
   writeFileSync(key,value){
    if(!changed&&(!late||key.startsWith(chrome+'.'))){
     changed=true;files.set(chrome,json(['c']));
     if(phase==='broken')files.set(last,'{');
    }
    files.set(key,value);
   },
   renameSync(a,b){
    if(phase==='io'&&b===last)throw Object.assign(new Error('write failed'),{code:'EIO'});
    files.set(b,files.get(a));files.delete(a);
   },unlinkSync(key){files.delete(key);}
  };
  const deps={'node:fs':fs,'node:path':posix,'node:os':{homedir:()=>'/private/test'},'node:crypto':{randomUUID:()=>String(++id)}};
  const module={exports:{}};
  runInNewContext(source,{module,require:key=>deps[key],__dirname:'/code'});
  const register=()=>module.exports.installMac({extensionId:'b'.repeat(32),app:'/mock/Test.app/Contents/MacOS/Test',home:'/private/test'});
  if(late)assert.throws(register,/registration changed.*shared launchers and 0 of 8.*Google\/Chrome .*companion/);
  else if(phase==='broken')assert.throws(register,/repair.*shared launchers and 7 of 8.*OperaGX .*ui_language/);
  else if(phase==='io')assert.throws(register,{code:'EIO',message:/write failed.*shared launchers and 7 of 8.*OperaGX .*ui_language/});
  else register();
  assert.equal(changed,true);
  assert.deepEqual(JSON.parse(files.get(chrome)).allowed_origins,(late?['c']:['b','c']).map(origin));
  assert.ok(![...files.keys()].some(p=>p.startsWith(chrome+'.')));
  if(phase==='broken'||phase==='io'){
   assert.equal(files.get(last),phase==='broken'?'{':undefined);
   assert.equal([...files.keys()].filter(p=>p.endsWith('.json')&&p!==last).length,7);
   assert.ok(![...files.keys()].some(p=>p.startsWith(last+'.')));
  }
 }
});

test('capture lease distinguishes busy and bad helpers, and returns a release handle',async()=>{
 const root=await mkdtemp(join(tmpdir(),'vocalume-capture-helper-'));
 try{
  const helper=join(root,'helper.cjs');
  await writeFile(helper,'process.exit(75)');
  assert.equal(await claimMacCapture(process.execPath,helper),null);
  await writeFile(helper,'process.stdout.write("X");process.stdin.resume()');
  await assert.rejects(claimMacCapture(process.execPath,helper),/Invalid VocaLume capture lock response/);
  await writeFile(helper,'setTimeout(()=>{process.stdout.write("1");process.stdin.resume()},2300)');
  const release=await claimMacCapture(process.execPath,helper);
  assert.equal(typeof release,'function');
  release();
 }finally{await rm(root,{recursive:true,force:true});}
});
