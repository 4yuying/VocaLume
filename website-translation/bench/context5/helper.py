from lab import *
A=q/'product/VocaLume.app/Contents/Resources'
binary=Path('VocaLume.app/Contents/Resources/bridge-scripts/bin/plamo-page')
lib=A/'app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal'
headers=W/'metal-duo/headers'
native=W/'study4/desktop-app/scripts'
def build():
 assert subprocess.check_output(['git','-C',headers,'rev-parse','HEAD'],text=True).strip()=='eaced9a156dcfc8133231a0a292cda094b9fdc78'
 old=(native/'plamo-page.mm').read_text()
 a='                auto token=q.replay[q.cursor++];\n                add(s,token,q.cursor==q.replay.size());\n'
 assert old.count(a)==1
 s=old.replace(a,(C/'replay.inc').read_text())
 src=q/'plamo-page.mm'
 if src.exists():assert src.read_text()==s
 else:src.write_text(s)
 dest=q/'compiled'
 if dest.exists():return
 subprocess.run(['xcrun','clang++','-O3','-std=c++17','-fobjc-arc','-target','arm64-apple-macos14.0','-framework','Accelerate','-framework','Foundation','-I'+str(native),'-I'+str(headers/'include'),'-I'+str(headers/'ggml/include'),'-L'+str(lib),'-lllama.metal.v0.9.0','-lggml-base','-lggml.metal.v0.9.0','-Wl,-rpath,'+str(lib),str(src),'-o',str(dest)],check=True,env=dict(os.environ,HOME=str(q/'home'),CFFIXED_USER_HOME=str(q/'home'),CLANG_MODULE_CACHE_PATH=str(q/'cache')))
 save(R/'原生比較封存.json',{str(z):sha(z) for z in [src,native/'plamo-page.mm',native/'plamo-metal.mm',q/'product'/binary,dest,C/'replay.inc',C/'helper.py',C/'probe.py',C/'development.tsv']})
if __name__=='__main__':build()
