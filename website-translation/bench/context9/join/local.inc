 if(local==='local-lines'){
  const current=await settings();
  check();
  if(!pageRun||priority||onPreview||glossary.length||current.speechMode!=='desktop'||selectedApi(current)!=='auto')throw new Error('cancelled');
  const value=await localTranslation(text,direction,LOCAL_LOAD_MS,[],false,false,undefined,pageRun,pageHeading,true);
  check();
  const sources=text.split('\n');
  const lines=value.trim().split(/\r?\n/u);
  if(lines.length!==sources.length)throw new Error('Invalid packed line count');
  // Each paragraph passes the ordinary single-paragraph output checks.
  return lines.map((line,i)=>validateTranslation(line.trim(),direction,sources[i],[],false,direction==='ja-zh')).join('\n');
 }
