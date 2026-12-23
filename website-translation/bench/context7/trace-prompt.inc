// Research harness only. Hash literal inputs at the decoder boundary, after
// encoding. No source text, generated tokens, links or account details.
#include <CommonCrypto/CommonDigest.h>
namespace {
void promptAudit(NSDictionary *job, int slot, int sequence, int tokens) {
    static FILE *report=[]()->FILE *{
        const char *label=getenv("VL_SIX_TIMING_LABEL");
        if (!label || !*label || std::strlen(label)>70) return nullptr;
        for(const unsigned char *p=(const unsigned char *)label;*p;++p)
            if(!std::isalnum(*p) && *p!='-' && *p!='_') return nullptr;
        const std::string file=std::string("/Volumes/VLWeb7/runs/")+label+"-prompt.tsv";
        return std::fopen(file.c_str(),"wx");
    }();
    if (!report) return;
    auto hash=[](NSString *text)->std::string {
        if (!text) return "-";
        auto bytes=[text dataUsingEncoding:NSUTF8StringEncoding];
        unsigned char raw[CC_SHA256_DIGEST_LENGTH];
        CC_SHA256(bytes.bytes,(CC_LONG)bytes.length,raw);
        static const char digits[]="0123456789abcdef";
        std::string out;
        for (auto v:raw) { out.push_back(digits[v>>4]);out.push_back(digits[v&15]); }
        return out;
    };
    NSString *context=nil,*input=nil,*before=nil;
    int terms=0;
    for (NSArray *part in job[@"parts"]) {
        if([part[1] boolValue]) {
            before=part[0];
            if ([before isEqualToString:@"<|plamo:index|>"]) ++terms;
        } else {
            if ([before isEqualToString:@"<|plamo:tag|>context<|plamo:msg|>"]) context=part[0];
            if ([before hasPrefix:@"<|plamo:tag|>input"]) input=part[0];
            before=nil;
        }
    }
    std::fprintf(report,"%d\t%d\t%d\t%s\t%s\t%d\n",sequence,slot,tokens,hash(input).c_str(),hash(context).c_str(),terms);
    std::fflush(report);
}
}
