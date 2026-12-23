// Alternate build for a slow external disk. Use the same-architecture 4.7.1
// distribution as the dependency source. Keep signed unpacked modules from it.
const fs=require('fs'),path=require('path'),{Readable}=require('stream'),assert=require('assert/strict'),{createHash}=require('crypto')
const build=process.env.BUILD,lab=process.env.LAB
const asar=require('module').createRequire(path.join(build,'package.json'))('@electron/asar')
const base=path.join(lab,'previous/VocaLume.app/Contents/Resources/app.asar')
const dest=path.join(lab,'local-pack/Contents/Resources/app.asar')
async function run(){
 fs.mkdirSync(path.dirname(dest),{recursive:true})
 assert(!fs.existsSync(dest))
 const snapshot=require(path.join(build,'scripts/build-provenance.cjs')).verifyBuild(build)
 const streams=[]
 for(const key of asar.listPackage(base)){
  const name=key.slice(1)
  const d=asar.statFile(base,name,false)
  if(name.startsWith('out/')&&!d.files&&!d.unpacked)continue
  let s={path:name,unpacked:Boolean(d.unpacked)}
  if(d.files){streams.push({...s,type:'directory'});continue}
  const file=base+'.unpacked/'+name
  if(d.link){
   const symlink=fs.readlinkSync(file)
   streams.push({...s,type:'link',symlink,stat:fs.lstatSync(file),streamGenerator:()=>Readable.from([])})
  }else if(d.unpacked) {
   streams.push({...s,type:'file',stat:fs.statSync(file),streamGenerator:()=>fs.createReadStream(file)})
  }else{
   streams.push({...s,type:'file',stat:{size:d.size,mode:d.executable?0o755:0o644},streamGenerator:()=>Readable.from([asar.extractFile(base,name)])})
  }
 }
 const previous=new Set(streams.map(s=>s.path))
 for(const name of [...snapshot.outputs.map(f=>f.path),'out/build-provenance.json']){
   const file=path.join(build,name)
   if(previous.has(name)){assert.deepEqual(asar.extractFile(base,name),fs.readFileSync(file));continue}
   streams.push({path:name,type:'file',stat:fs.statSync(file),unpacked:false,streamGenerator:()=>fs.createReadStream(file)})
 }
 await asar.createPackageFromStreams(dest,streams)
 const digest=createHash('sha256').update(asar.getRawHeader(dest).headerString).digest('hex')
 for(const s of streams)if(!s.unpacked&&s.type==='file'){
    assert.deepEqual(asar.extractFile(dest,s.path),s.path.startsWith('out/')?fs.readFileSync(path.join(build,s.path)):asar.extractFile(base,s.path))
 }
 console.log('Verified all packed file contents, entries',streams.length)
 fs.writeFileSync(lab+'/local-pack/archive-hash.txt',digest)
}
run().catch(err=>{console.error(err.message.slice(0,700),err.stack.split('\n').slice(-4));process.exitCode=1})
