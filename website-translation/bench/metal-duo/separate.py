from pathlib import Path
import subprocess
s=Path('variant.mm').read_text().replace('    bool deviceSampling=false;','    bool deviceSampling=false, separate=false;')
s=s.replace('mode=="sample"};','mode=="sample",mode=="separate"};').replace('if (mode=="unified")','if (mode=="unified"||mode=="separate")')
s=s.replace('                    if (q.id<0) continue;\n                    ++active;',"""                }
                int prep=-1;
                if(separate) {
                    for(int s=0;s<lanes;++s) if(stream[s].id>=0 && !stream[s].feed) {
                        prep=s;
                        break;
                    }
                }
                for(int s=0;s<lanes;++s) {
                    auto &q=stream[s];
                    if(q.id<0 || (prep>=0 && prep!=s)) continue;
                    ++active;""")
s=s.replace('q.cached.size()+512/lanes','q.cached.size()+(separate?512:512/lanes)')
runner=Path('config-run.py').read_text().replace("prefix='config-'","prefix='separate-'").replace("'last-config'","'last-separate'")
runner=runner.replace("['base','sample','threads','unified']","['base','unified','separate']").replace("if mode=='unified'","if mode!='base'").replace("'./variant'","'./split-probe'")
Path('separate-run.py').write_text(runner)
Path('split-probe.mm').write_text(s)
build=next(x for x in Path('prepare.sh').read_text().splitlines() if x.startswith('xcrun '))
subprocess.run(build.replace('probe.mm -o duo-probe','split-probe.mm -o split-probe').split(),check=True)
