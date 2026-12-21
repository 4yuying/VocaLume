// Registration exists only in a new temporary Chromium user data directory.
// No system registration or fallback to the installed application.
import { createHash } from 'node:crypto'
import { copyFile, mkdir, writeFile, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
export async function register({binary,root,dir,support}) {
  assert.equal(dir.startsWith(process.env.W+'/tmp/vl-port-'),true)
  assert.equal(resolve(root),root)
  const id=createHash('sha256').update(root).digest('hex').slice(0,32)
    .replace(/./g,n=>String.fromCharCode(97+parseInt(n,16)))
  const allowed_origins=['chrome-extension://'+id+'/']
  const folder=join(dir,'browser','NativeMessagingHosts')
  await mkdir(folder,{recursive:true})
  await copyFile(join(root,'desktop/capture-lease.mjs'),join(support,'capture-lease.mjs'))
  const files=[]
  const marker=join(dir,'native-start.log')
  const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"
  for(const [name,option] of [['org.jtl.companion',''],['org.jtl.ui_language',' --ui-language']]){
    const path=join(support,'launch-'+name)
    const script=['#!/bin/sh','set -eu','test "$1" = '+quote(allowed_origins[0]),'test "$HOME" = '+quote(dir),
      'test "$CFFIXED_USER_HOME" = '+quote(dir),'echo '+name+' >> '+quote(marker),
      'exec /usr/bin/env ELECTRON_RUN_AS_NODE=1 '+quote(binary)+' '+quote(join(support,'bench-host.cjs'))+option,''].join('\n')
    await writeFile(path,script,{mode:0o700,flag:'wx'})
    const manifest={name,description:'VocaLume isolated test',path,type:'stdio',allowed_origins}
    await writeFile(join(folder,name+'.json'),JSON.stringify(manifest),{mode:0o600,flag:'wx'})
    files.push(manifest)
  }
  return {id,files,marker,started:async()=>await readFile(marker,'utf8').catch(()=>'')}
}
