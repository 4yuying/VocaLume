"""Prepare a CSS and selector delta in an externally isolated directory."""
from pathlib import Path
import os,subprocess
W=Path(os.environ['W'])
work=W/'layout-dev'
old=W/'web-candidate9/candidate/extension'
script=Path('reader/content.js')
for version,toolbar,labels in [('baseline',False,False),('bar',True,False),('spacing',True,True)]:
 directory=work/version
 if not directory.exists():
  directory.mkdir(exist_ok=True,parents=True)
  subprocess.run(['cp','-cR',str(old),str(directory)],check=True)
 text=(old/script).read_text()
 if toolbar:text=text.replace('      .pill.above{','''      @media (min-width: 720px){
        :host([data-reader-toolbar]) .pill{margin-block:0;box-shadow:0 1px 4px rgba(15,23,42,.12)}
      }
      .pill.above{''')
 if labels:text=text.replace("""      element.matches('header a,nav a,aside p,h1,h2,h3,th,td,[role="heading"],[role="log"] > div') &&""", """      (element.matches('header a,nav a,aside p,h1,h2,h3,th,td,[role="heading"],[role="log"] > div') ||
        // One short standalone caption or card. The atomic inline phrase and
        // collapsible separator wrap as a unit when there is no space.
        element.matches('figcaption,article > p:only-child,.card > p:only-of-type,.cards article > p:only-of-type,[itemprop="comment"] > p:only-child,[role="feed"] article > p:only-of-type') &&
        !element.querySelector(':scope > :not([data-vlr])')) &&""")
 (directory/'extension'/script).write_text(text)
