"""macOS built-in synthetic voice, 16 kHz mono, no microphone or recording."""
import hashlib, json, pathlib, subprocess, sys, tempfile, wave
root = pathlib.Path(sys.argv[1])
lines = ['今日は少し早めに配信を終わります。', '明日の朝は雨が降るかもしれません。', '音が小さかったら教えてください。', 'まだチケットを買っていません。', '来週の火曜日は配信しません。', '新しいマイクを使っているので、声が聞こえにくかったらコメントで教えてください。']
ends = []
pcm = bytes(32000*2)
with tempfile.TemporaryDirectory() as stage:
    for idx, sentence in enumerate(lines):
        path = pathlib.Path(stage)/f'{idx}.wav'
        subprocess.run(['say','-v','Kyoko','-r','184','--file-format=WAVE','--data-format=LEI16@16000','-o',str(path),sentence],check=True)
        with wave.open(str(path)) as w:
            assert w.getnchannels()==1 and w.getframerate()==16000 and w.getsampwidth()==2
            pcm += w.readframes(w.getnframes())
        ends.append(len(pcm)/32)
        pcm += bytes(48000)
audio = root/'ja.wav'
with wave.open(str(audio),'wb') as w:
    w.setparams((1,2,16000,0,'NONE','NONE'))
    w.writeframes(pcm)
(root/'ja.json').write_text(json.dumps(dict(text=lines,speechFileEndsMs=ends,durationMs=len(pcm)/32,sha256=hashlib.sha256(audio.read_bytes()).hexdigest(),textRequestAtMs=[int(n)-650 for n in ends[:4]]),ensure_ascii=False,indent=2))
