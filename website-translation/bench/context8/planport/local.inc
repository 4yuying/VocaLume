 if(local==='local-lines'){
  const current=await settings();
  check();
  if(!pageRun||priority||pageHeading||onPreview||glossary.length||current.speechMode!=='desktop'||selectedApi(current)!=='auto')throw new Error('cancelled');
  const value=await localTranslation(text,direction,LOCAL_LOAD_MS,[],false,false,undefined,pageRun,undefined,true);
  check();
  const sources=text.split('\n');
  const lines=value.trim().split(/\r?\n/u);
  if(lines.length!==sources.length)throw new Error('Invalid packed line count');
  return lines.map((line,i)=>{
   const prefix='[0'+(i+1)+']';
   if(!line.trim().startsWith(prefix))throw new Error('Invalid packed line order');
   const answer=validateTranslation(line.trim().slice(prefix.length).trim(),direction,sources[i].slice(5),[],false,direction==='ja-zh');
   return prefix+' '+answer;
  }).join('\n');
 }
