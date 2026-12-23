"""The pinned test browser (Chromium 145, playwright 1208) left the user's cache on 2026-12-22.
Round 9 uses a byte-equal copy on the research volume. Import after run8/browser8."""
from pathlib import Path
import sys
BROWSERS=Path('/Volumes/VLWeb7/browsers')
assert (BROWSERS/'chromium-1208/INSTALLATION_COMPLETE').is_file()
def wrap(fn):
 def env(home=None):return dict(fn(home),PLAYWRIGHT_BROWSERS_PATH=str(BROWSERS))
 return env
import run8,lab7
new=wrap(lab7.env)
def use():
 for n in ('run8','testbed8','trial8','pages8','browser8'):
  m=sys.modules.get(n)
  if m and hasattr(m,'env'):m.env=new
use()
