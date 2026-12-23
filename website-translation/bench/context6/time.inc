// Test harness only. Integer timings, IDs and counts; never log text or tokens.
#include <cctype>
#include <cstdio>
#include <cstdlib>
namespace {
FILE *timingLog=nullptr;
long long wallMicros() {
    using namespace std::chrono;
    return duration_cast<microseconds>(system_clock::now().time_since_epoch()).count();
}
void stamp(const char *stage, int id=0, long n=0, long paired=0, long calls=0, long rechecks=0) {
    if(timingLog) std::fprintf(timingLog,"%lld\t%s\t%d\t%ld\t%ld\t%ld\t%ld\n",wallMicros(),stage,id,n,paired,calls,rechecks);
}
void openTiming(){
    const char *name=std::getenv("VL_SIX_TIMING_LABEL");
    if(!name || !*name || std::strlen(name)>70)return;
    for(const unsigned char *p=(const unsigned char *)name; *p; ++p)
        if(!std::isalnum(*p) && *p!='-' && *p!='_') return;
    const std::string file=std::string("/Volumes/VLWeb471/study6/runs/")+name+"-native.tsv";
    timingLog=std::fopen(file.c_str(),"wx");
    stamp("entry");
}
}
