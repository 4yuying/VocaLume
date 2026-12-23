from pathlib import Path
import difflib,json
base=Path(__file__).resolve().parent
src=base.parents[1]/'VocaLume-4.7.2/repo/extension'
files={}
def sub(name,old,new):
 s=files.get(name,(src/name).read_text())
 assert s.count(old)==1,old
 files[name]=s.replace(old,new)
sub('background.js',"{type:'offscreen-start',streamId,mode:","{type:'offscreen-start',tabId,streamId,mode:")
sub('offscreen.js','s.worker?.terminate();s.vad?.terminate();s.node?.disconnect();s.source?.disconnect();','s.worker?.terminate();s.vad?.terminate();s.node?.disconnect();s.source?.disconnect();s.playback?.disconnect();')
sub('offscreen.js','s.source=s.context.createMediaStreamSource(s.stream);s.source.connect(s.context.destination);',"""if(active!==s)return;
  s.source=s.context.createMediaStreamSource(s.stream);
  // Only the listening branch changes level. VAD and ASR always get the original stream.
  if(s.context.createGain){
   s.playback=s.context.createGain();s.playbackLevel=100;s.lastAudible=100;s.tabId=m.tabId;
   s.source.connect(s.playback);s.playback.connect(s.context.destination);
  }else s.source.connect(s.context.destination);""")
sub('offscreen.js'," if(m.type==='offscreen-performance'){",""" if(m.type==='tab-playback'){
  if(!s.id||s.id!==chrome.runtime.id||s.url!==chrome.runtime.getURL('popup.html'))return;
  const a=active;
  if(!a?.playback||a.stopping||!Number.isSafeInteger(m.tabId)||m.tabId!==a.tabId){
   reply({ok:false});return;
  }
  if(m.action!=='read'){
   if(!a.session||m.session!==a.session){reply({ok:false});return;}
   const level=m.action==='toggle'?(a.playbackLevel===0?a.lastAudible:0):m.action==='set'?m.level:null;
   if(!Number.isInteger(level)||level<0||level>100){reply({ok:false});return;}
   const gain=a.playback.gain,now=a.context.currentTime;
   if(gain.cancelAndHoldAtTime)gain.cancelAndHoldAtTime(now);
   else{const current=gain.value;gain.cancelScheduledValues(now);gain.setValueAtTime(current,now);}
   gain.linearRampToValueAtTime(level/100,now+0.015);
   if(level>0)a.lastAudible=level;
   a.playbackLevel=level;
  }
  reply({ok:true,text:{session:a.session,level:a.playbackLevel}});return;
 }
 if(m.type==='offscreen-performance'){""")
sub('popup.html','  <section id="speechDock"',"""  <div class="tab-playback" id="tabPlayback" hidden>
    <label for="playbackLevel">分頁音量</label>
    <input type="range" id="playbackLevel" min="0" max="100" step="1" value="100" aria-describedby="playbackHint">
    <output for="playbackLevel" id="playbackValue">100%</output>
    <button type="button" id="playbackToggle">靜音</button>
    <span id="playbackHint">只調整播放音量，不影響字幕辨識。</span>
  </div>
  <section id="speechDock" """.rstrip())
sub('popup.css','.speech-status { flex: 1 1 auto;',""".tab-playback {
  display: grid; grid-template-columns: auto minmax(0, 1fr) 5ch auto;
  gap: 4px 10px; align-items: center; padding: 8px 14px;
  flex-shrink: 0; border-top: 1px solid var(--line); background: var(--ink);
}
.tab-playback label { margin: 0; font-weight: 600; }
.tab-playback input[type=range] { min-width: 0; margin: 0; height: 32px; }
.tab-playback output { text-align: right; font-variant-numeric: tabular-nums; color: var(--mint); }
.tab-playback button { min-width: 64px; min-height: 32px; padding: 4px 8px; }
.tab-playback span { grid-column: 1 / -1; color: var(--muted); font-size: 12px; }
.speech-status { flex: 1 1 auto;""")
sub('popup.js','let supportedTab = false;',"""let supportedTab = false;
let popupTabId, playbackSession, playbackRevision = 0, playbackWriting = false;""")
sub('popup.js',"  supportedTab = Boolean(url", "  popupTabId = tab?.id;\n  supportedTab = Boolean(url")
sub('popup.js','function renderSpeech() {',"""function showPlayback(level) {
  $('#playbackLevel').value = String(level);
  $('#playbackValue').textContent = level + '%';
  $('#playbackToggle').textContent = level === 0 ? '取消靜音' : '靜音';
}
function playbackAvailable() {
  return supportedTab && Number.isSafeInteger(popupTabId) && lastHealth.captureTabId === popupTabId &&
    lastHealth.running && !lastHealth.draining && !lastHealth.controlBusy && !pendingAction &&
    !connectionError && ['browser', 'desktop'].includes(lastHealth.captureRole);
}
async function playback(action, level) {
  if (!playbackAvailable()) {
    playbackRevision++;
    playbackSession = undefined;
    playbackWriting = false;
    $('#tabPlayback').hidden = true;
    return;
  }
  const write = action !== 'read';
  if (write ? !playbackSession : playbackWriting) return;
  const revision = ++playbackRevision;
  playbackWriting = write;
  if (action === 'set') showPlayback(level);
  try {
    const state = await send({type: 'tab-playback', action, tabId: popupTabId, session: playbackSession, level});
    if (revision !== playbackRevision || !playbackAvailable()) return;
    playbackSession = state.session;
    showPlayback(state.level);
    $('#tabPlayback').hidden = false;
  } catch {
    if (revision === playbackRevision) {
      playbackSession = undefined;
      $('#tabPlayback').hidden = true;
    }
  } finally {
    if (revision === playbackRevision) playbackWriting = false;
  }
}
listen('#playbackLevel', 'input', e => playback('set', Number(e.target.value)));
listen('#playbackToggle', 'click', () => playback('toggle'));

function renderSpeech() {
  void playback('read');""")
terms=[('分頁音量','Tab volume','分页音量','タブ音量','탭 음량'),('靜音','Mute','静音','ミュート','음소거'),('取消靜音','Unmute','取消静音','ミュート解除','음소거 해제'),('只調整播放音量，不影響字幕辨識。','Only playback changes. Caption recognition is unaffected.','只调整播放音量，不影响字幕识别。','再生音量だけを調整します。字幕の音声認識には影響しません。','재생 음량만 조절합니다. 자막 음성 인식에는 영향을 주지 않습니다.')]
for file,at,i in [('ui-messages.mjs',"  '正在確認字幕狀態…':",1),('ui-messages-zh-cn.mjs','export const UI_ZH_CN = {\n',2),('ui-messages-ja.mjs','export const UI_JA = {\n',3),('ui-messages-ko.mjs','export const UI_KO = {\n',4)]:
 s=(src/file).read_text()
 lines=''
 for t in terms:
  key=t[0 if i<3 else 1]
  if any(q+key+q+':' in s for q in ['"',"'"]):continue
  lines+='  '+json.dumps(key,ensure_ascii=False)+': '+json.dumps(t[i],ensure_ascii=False)+',\n'
 sub(file,at,lines+at if i==1 else at+lines)
for file,content in files.items():
 (base/'extension'/file).write_text(content)
