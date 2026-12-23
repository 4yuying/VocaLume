// Passive counter on the disposable test App's own newline-delimited socket.
// No wrapping connectNative, extra client, writes, message changes or future input.
export function watchTitles({app},path) {
 if(process.env.HOME!==app.getPath('userData') || !path.startsWith(process.env.W+'/tmp/vl-port-') ||
    path!==process.env.HOME+'/Library/Application Support/JapaneseLiveCaption/desktop.sock')throw Error('Unexpected test socket')
 const server=process._getActiveHandles().find(h=>h.listening&&h.address?.()===path)
 if(!server)throw Error('Missing test server')
 const {createHash}=process.getBuiltinModule('crypto')
 const hash=t=>createHash('sha256').update(t).digest('hex')
 const {StringDecoder}=process.getBuiltinModule('string_decoder')
 const counters=globalThis.__vlBlindAudit={rows:[],invalid:0}
 server.on('connection',socket=>{
  // Only observe when the actual App already accepted this client.
  if(!socket.listenerCount('data')){counters.invalid++;return}
  let rest=''
  const decoder=new StringDecoder('utf8')
  socket.on('data',chunk=>{
   const lines=(rest+(typeof chunk==='string'?chunk:decoder.write(chunk))).split('\n')
   rest=lines.pop()
   for(const line of lines){
    try{
     const m=JSON.parse(line)
     if(m.op==='translate')counters.rows.push({at:Date.now(),textHash:hash(m.text),group:!!m.pageRun,
       direction:m.direction,style:m.writingStyle,quality:m.quality,headingHash:m.pageHeading?hash(m.pageHeading):null,terms:!!m.youtubeGlossary?.length})
    }catch{counters.invalid++}
   }
  })
 })
}
