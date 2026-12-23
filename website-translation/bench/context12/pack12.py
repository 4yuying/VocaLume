"""Round 12: round 11's early load, plus an identity for the native decoders so macOS gives them their
own compiled-kernel cache. Without one they share a 1 GB cache with every nameless program."""
import sys
from pathlib import Path
H=Path(__file__).resolve().parent
sys.path.insert(0,str(H.parent/'context11'))
import pack11
from pack11 import pack8,assemble8
F='desktop-app/scripts/build-plamo-metal.cjs'
EDITS=[("  for (const name of helpers) execFileSync('/usr/bin/xcrun', [","""  // An identifier gives each decoder its own Metal cache. Programs without one share a cache that
  // others fill, and compiling the kernels again takes 4 to 6 seconds.
  const identify = name => {
    const file = path.join(src, name + '.plist')
    fs.writeFileSync(file, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.jtl.desktop.${name}</string><key>CFBundleName</key><string>${name}</string></dict></plist>
`)
    return '-Wl,-sectcreate,__TEXT,__info_plist,' + file
  }
  for (const name of helpers) execFileSync('/usr/bin/xcrun', ["""),
 ("    '-Wl,-rpath,@executable_path/../../' + lib,","    '-Wl,-rpath,@executable_path/../../' + lib, identify(name),")]
# The study compiles its instrumented decoder itself, so its link step gets the same identity.
import subprocess
real=subprocess.run
def linked(cmd,*a,**k):
 if isinstance(cmd,list)and 'clang++'in cmd and str(cmd[-1]).endswith('/plamo-page'):
  f=Path(cmd[-1]).parent/'plamo-page.plist'
  f.write_text("""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.jtl.desktop.plamo-page</string><key>CFBundleName</key><string>plamo-page</string></dict></plist>
""")
  cmd=[*cmd,'-Wl,-sectcreate,__TEXT,__info_plist,'+str(f)]
 return real(cmd,*a,**k)
subprocess.run=linked
eleven=pack11.option
def option(flags):
 files=eleven(flags);s=files.setdefault(F,pack8.original(F))
 for a,b in EDITS:
  assert s.count(a)==1,(s.count(a),a[:60]);s=s.replace(a,b)
 files[F]=s;return files
pack8.option=assemble8.option=option
if __name__=='__main__':
 action,*a=sys.argv[1:]
 if action=='build':pack8.runtime8(a[0],a[1:])
 elif action=='source':print(pack8.source(a))
 elif action=='export':pack8.export(a[0],a[1],a[2:])
