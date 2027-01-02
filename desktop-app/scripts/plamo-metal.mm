// One local, greedy PFML3 sequence. Built against the exact llama.cpp bundle
// shipped by node-llama-cpp. The parent serializes jobs and owns validation.
#import <Foundation/Foundation.h>
#include <Accelerate/Accelerate.h>
#include "llama.h"
#include <algorithm>
#include <cmath>
#include <csignal>
#include <iostream>
#include <vector>

// Only the final token in each prompt needs logits. Bound the Metal
// prefill graph and scratch buffers without reducing the context length.
constexpr int promptBatch = 128;
using Tokens = std::vector<llama_token>;
static volatile sig_atomic_t cancelled = 0;
static void interrupt(int) { cancelled = 1; }

static Tokens encode(const llama_vocab *vocab, NSString *value, bool special) {
    NSData *data = [value dataUsingEncoding:NSUTF8StringEncoding];
    if (!data.length || data.length > 65536) return {};
    Tokens ids(data.length + 8);
    int n = llama_tokenize(vocab, (const char *)data.bytes, (int)data.length,
                           ids.data(), (int)ids.size(), false, special);
    if (n <= 0) return {};
    ids.resize(n);
    return ids;
}

struct Decoder {
    llama_context *ctx;
    const llama_vocab *vocab;
    llama_token tag, bos;
    Tokens cache;

    const char *run(NSDictionary *request) {
        NSArray *parts = request[@"parts"];
        const int limit = [request[@"limit"] intValue];
        if (![parts isKindOfClass:NSArray.class] || limit < 1 || limit > 512) return "error";
        Tokens prompt;
        if (llama_vocab_get_add_bos(vocab)) prompt.push_back(llama_vocab_bos(vocab));
        for (NSArray *piece in parts) {
            if (cancelled) return "cancelled";
            if (![piece isKindOfClass:NSArray.class] || piece.count != 2 ||
                ![piece[0] isKindOfClass:NSString.class]) return "error";
            if (![piece[0] length]) continue;
            auto ids = encode(vocab, piece[0], [piece[1] boolValue]);
            if (ids.empty()) return "error";
            prompt.insert(prompt.end(), ids.begin(), ids.end());
        }
        // Let the standard implementation handle context shifting. Never
        // remove the beginning of a document just to fit this fast path.
        if (prompt.empty() || prompt.size() + limit > 2048 || prompt.size() > 1536) return "standard";
        size_t shared = 0;
        while (shared + 1 < prompt.size() && shared < cache.size() && cache[shared] == prompt[shared]) ++shared;
        auto mem = llama_get_memory(ctx);
        if (shared < cache.size() && !llama_memory_seq_rm(mem, 0, (int)shared, -1)) {
            llama_memory_clear(mem, true);
            shared = 0;
        }
        cache.resize(shared);
        // llama_batch_get_one asks for the last row by default. Intermediate
        // prompt blocks only populate KV, just like the page decoder's prefill.
        int8_t noOutput[promptBatch] = {};
        const auto decode = [&](llama_token *p, int n, bool sample) {
            auto batch = llama_batch_get_one(p, n);
            if (!sample) batch.logits = noOutput;
            if (llama_decode(ctx, batch) != 0) return false;
            cache.insert(cache.end(), p, p+n);
            return true;
        };
        for (size_t i = shared; i < prompt.size(); i += promptBatch) {
            if (cancelled) return "cancelled";
            const int n = (int)std::min<size_t>(promptBatch, prompt.size()-i);
            if (!decode(prompt.data()+i, n, i+n == prompt.size())) return "error";
        }
        for (int i = 0; i < limit; ++i) {
            if (cancelled) return "cancelled";
            const float *logits = llama_get_logits_ith(ctx, -1);
            if (!logits) return "error";
            if (cancelled) return "cancelled";
            // Same temperature-zero choice without rebuilding a full table
            // of token candidates, penalties or probabilities at each step.
            float score;
            vDSP_Length index;
            vDSP_maxvi(logits, 1, &score, &index, llama_vocab_n_tokens(vocab));
            if (!std::isfinite(score)) return "error";
            llama_token next = (llama_token)index;
            if (next == tag || next == bos || llama_vocab_is_eog(vocab, next)) return "done";
            char bytes[1024];
            int n = llama_token_to_piece(vocab, next, bytes, sizeof(bytes), 0, false);
            if (n < 0) return "error";
            if (n) {
                auto data = [NSData dataWithBytes:bytes length:n];
                std::cout << "t" << [data base64EncodedStringWithOptions:0].UTF8String << std::endl;
            }
            // No one consumes a prediction beyond the last permitted token.
            if (i+1 == limit) return "limit";
            if (cancelled) return "cancelled";
            if (!decode(&next, 1, true)) return "error";
        }
        return "limit";
    }
};

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 4) return 1;
        signal(SIGUSR1, interrupt);
        ggml_backend_load_all_from_path(argv[2]);
        if (!ggml_backend_dev_by_type(GGML_BACKEND_DEVICE_TYPE_GPU)) return 2;
        llama_backend_init();
        auto params = llama_model_default_params();
        params.n_gpu_layers = 99;
        auto model = llama_model_load_from_file(argv[1], params);
        if (!model || llama_model_n_layer(model) != 16) return 3;
        auto vocab = llama_model_get_vocab(model);
        auto tag = encode(vocab, @"<|plamo:tag|>", true);
        auto bos = encode(vocab, @"<|plamo:bos|>", true);
        if (tag.size()!=1 || bos.size()!=1) return 4;
        auto opts = llama_context_default_params();
        opts.n_ctx = 2048;
        opts.n_batch = opts.n_ubatch = promptBatch;
        opts.n_threads = opts.n_threads_batch = 1;
        opts.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_ENABLED;
        if (std::string(argv[3]) == "q8") opts.type_k = opts.type_v = GGML_TYPE_Q8_0;
        auto ctx = llama_init_from_model(model, opts);
        if (!ctx) return 5;
        Decoder decoder{ctx, vocab, tag[0], bos[0], {}};
        std::cout << "ready" << std::endl;
        std::string line;
        while (std::getline(std::cin, line)) {
            @autoreleasepool {
                cancelled = 0;
                NSData *data = [NSData dataWithBytes:line.data() length:line.size()];
                id job = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                const bool valid = [job isKindOfClass:NSDictionary.class];
                // A signal sent before getline returned was cleared above. Only
                // clients requesting this acknowledgement can replay it safely.
                if (valid && [job[@"ack"] boolValue]) std::cout << "started" << std::endl;
                const char *status = valid ? decoder.run(job) : "error";
                if (std::string(status) == "error" || cancelled) {
                    llama_memory_clear(llama_get_memory(ctx), true);
                    decoder.cache.clear();
                }
                std::cout << status << std::endl;
            }
        }
        llama_free(ctx);
        llama_model_free(model);
        llama_backend_free();
    }
    return 0;
}
