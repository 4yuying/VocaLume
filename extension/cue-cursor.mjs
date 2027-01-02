import {completeSentence, unfinishedSentence} from './sentence-boundary.mjs';

const restorable=text=>/[。！？.!?][」』）)]*$/u.test(text.trim())&&!unfinishedSentence(text);

// Keep all recognized clauses until their translation has actually been shown.
// A rolling ASR result may contain several sentences on its very first update.
export class CueCursor {
 constructor(){this.reset();}
 reset(){this.id=null;this.delivered=null;}
 confirm(item){if(this.delivered?.item===item)this.delivered.previous=null;}
 markDelivered(id,fullText,shownText,item){
  if(id!==this.id||!fullText||!shownText)return;
  // A clipped preview can finish translating before the full reading returns.
  // Keep the last complete pair across the clip, never a chain of fragments.
  const last=this.delivered;
  const pair=last&&restorable(last.shownText)?last:last?.previous;
  const previous=!item?.final&&pair?.item&&!pair.item.final&&(
   (fullText.length>pair.fullText.length&&fullText.startsWith(pair.fullText))||
   (pair.fullText.startsWith(fullText)&&!restorable(shownText))
  )?pair:null;
  this.delivered={fullText,shownText,item,previous};
 }
 select(text,id){return this.resolve(text,id).text;}
 resolve(text,id,allowRetraction=false){
  const full={text:text.trim()};
  if(id!==this.id){this.id=id;this.delivered=null;}
  const delivered=this.delivered;
  if(allowRetraction&&delivered?.item&&!delivered.item.final){
   for(let prior=delivered.previous;prior;prior=prior.previous){
    if(prior.fullText!==full.text)continue;
    this.delivered=prior;
    return {text:prior.shownText,confirmed:prior.item,retracted:true};
   }
  }
  if(!delivered||!/[。！？.!?][」』）)]*$/u.test(delivered.shownText.trim()))return full;
  let normalized='',prefix='';const positions=[];
  for(let i=0;i<text.length;i++)if(!/[\p{P}\s]/u.test(text[i])){normalized+=text[i];positions.push(i);}
  prefix=delivered.fullText.replace(/[\p{P}\s]/gu,'');
  // If the recognizer revised an earlier word, do not guess which text was
  // already translated: return the complete hypothesis for correction.
  if(!prefix||!normalized.startsWith(prefix))return full;
  const next=normalized.slice(prefix.length);
  if(!next)return {text:delivered.shownText,confirmed:delivered.item};
  // A short or dependent ending may negate/reverse an apparently complete
  // first hypothesis. Translate it with the prior context rather than dropping
  // it or treating an orphan suffix as a complete new sentence.
  if(next.length<4||unfinishedSentence(delivered.shownText)||/^(?:つもり|予定|わけ|はず)(?:は|が|じゃ|では|です|だ|で|も|な)/u.test(next))return full;
  return {text:text.slice(positions[prefix.length]).trim(),after:delivered.item};
 }
}

const ccQuietMs = 550;
const ccMaxWaitMs = 1400;
const ccMaxChars = 120;
const ccEndPunctuation = /[。！？.!?]+[」』”"）)]*$/u;
const ccKey = text => text.replace(ccEndPunctuation, '').trimEnd();

// Sliding window overlap adapted from jammaru/sakutto src/captions/asr-stream.ts
// f7ee8bc6d0f6d61a779ec4033042a9d3ad2ea141, Copyright (c) 2026 jammaru.
// MIT license included at reader/vendor/ocr/SAKUTTO-LICENSE.txt.
const SPACELESS_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
function rollingCaptionDelta(previous, next) {
  if (previous.length === 0) return { delta: next, continued: false };
  if (next === previous || previous.startsWith(next)) return { delta: '', continued: true };
  if (next.startsWith(previous)) return { delta: next.slice(previous.length), continued: true };
  const max = Math.min(previous.length, next.length);
  for (let length = max; length >= 1; length -= 1) {
    const overlap = previous.slice(previous.length - length);
    if (!next.startsWith(overlap)) continue;
    const before = previous[previous.length - length - 1] ?? '';
    const after = next[length] ?? '';
    if (wholeWordEdge(before, after)) return { delta: next.slice(length), continued: true };
  }
  return { delta: next, continued: false };
}

function wholeWordEdge(before, after) {
  // Scripts without spaces delimit words per character, so their boundaries stay valid.
  if (SPACELESS_SCRIPT.test(before) || SPACELESS_SCRIPT.test(after)) return true;
  const edge = /[\s,.;:!?()[\]'"\u3000\u3001\u3002\uff0c\uff0e\uff01\uff1f]/u;
  return (before.length === 0 || edge.test(before)) && (after.length === 0 || edge.test(after));
}

function extendsCue(previous, next) {
 if (next.startsWith(previous)) return true;
 // Rolling CC can revise the last word, or remove words before inserting a
 // correction. Require a real common prefix before treating it as one cue.
 let matched = 0;
 while (matched < previous.length && matched < next.length && previous[matched] === next[matched]) matched++;
 return matched >= 4 && matched >= Math.min(previous.length, next.length) * .6;
}

// Consecutive player snapshots are revisions of the same cue until it settles.
// Specs and production supply a monotonic local time so the bounds are testable.
export class RollingCaptionBuffer {
 constructor() { this.reset(); }

 reset() {
  this.pending = null;
  this.lastSnapshot = '';
  this.lastCommitted = '';
  this.lastOutput = '';
 }

 flush() {
  const text = this.pending?.text;
  this.pending = null;
  if (!text || ccKey(this.lastSnapshot) === ccKey(this.lastCommitted)) return [];
  this.lastCommitted = this.lastSnapshot;
  this.lastOutput = text;
  return [text];
 }

 update(snapshot, now, language) {
  const visible = String(snapshot || '').replace(/\s+/g, ' ').trim();
  if (!visible) {
   const finished = this.flush();
   this.reset();
   return finished;
  }

  const finished = [];
  if (visible !== this.lastSnapshot) {
   const previous = this.lastSnapshot;
   const continuing = extendsCue(previous, visible);
   const tail = this.lastOutput;
   // A reflow can restore the full line after the player showed only its tail.
   const restored = tail && previous === this.lastCommitted && tail.endsWith(previous);
   const shiftedPastCommitted = tail && (previous.endsWith(tail) || restored) &&
     (ccKey(visible) === ccKey(tail) || (completeSentence(tail, language) && visible.startsWith(tail)));
   const pendingText = this.pending?.text;
   const shiftedToPending = pendingText && (previous.endsWith(pendingText) || this.pending.head) && visible.startsWith(pendingText);
   // Keep a rolled-off head only while its sentence is still pending.
   // Require substantial overlap so common single kana cannot join unrelated lines.
   let head = continuing ? this.pending?.head || '' : '';
   if (!continuing && pendingText && !shiftedToPending && !shiftedPastCommitted) {
    const {delta, continued} = rollingCaptionDelta(pendingText, visible);
    const overlap = visible.length - delta.length;
    if (continued && overlap >= 4 && pendingText.endsWith(visible.slice(0, overlap))) {
     head = pendingText.slice(0, -overlap);
    }
   }
   if (!continuing && head) {
    this.lastCommitted = '';
   } else if (!continuing && shiftedPastCommitted) {
    // Two-line CC windows discard the older line as a new one arrives.
    this.lastCommitted = tail;
   } else if (!continuing && shiftedToPending) {
    this.lastCommitted = '';
   } else if (!continuing) {
    finished.push(...this.flush());
    this.lastCommitted = '';
    this.lastOutput = '';
   }
   this.lastSnapshot = visible;
   // Drop a translated prefix only if the latest snapshot preserves its
   // sentence terminator. A rewritten ending can change the whole meaning.
   const prefix = this.lastCommitted;
   const text = head ? head + visible : prefix && completeSentence(prefix, language) && visible.startsWith(prefix)
    ? visible.slice(prefix.length).trimStart()
    : visible;
   if (text && ccKey(visible) !== ccKey(this.lastCommitted)) {
    this.pending = {text, head, startedAt: this.pending?.startedAt ?? now, changedAt: now};
   } else {
    this.pending = null;
   }
  }

  const cue = this.pending;
  if (cue && (completeSentence(cue.text, language) || cue.text.length >= ccMaxChars ||
      now - cue.changedAt >= ccQuietMs || now - cue.startedAt >= ccMaxWaitMs)) {
   finished.push(...this.flush());
  }
  return finished;
 }
}
