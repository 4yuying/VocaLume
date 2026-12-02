#include "PlamoNative.h"
#include "llama.h"

#include <algorithm>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

struct vocalume_plamo {
    std::unique_ptr<llama_model, decltype(&llama_model_free)> model{nullptr, llama_model_free};
    std::unique_ptr<llama_context, decltype(&llama_free)> context{nullptr, llama_free};
};

namespace {
constexpr int context_tokens = 768;
constexpr int prompt_batch = 32;
constexpr int output_limit = 192;
constexpr std::string_view tag = "<|plamo:tag|>";
constexpr std::string_view bos = "<|plamo:bos|>";
constexpr std::string_view prompt_start = "<|plamo:tag|>dataset<|plamo:msg|>translation";
constexpr std::string_view language_field = "<|plamo:key|>lang<|plamo:val|>";
constexpr std::string_view msg = "<|plamo:msg|>";
constexpr std::pair<std::string_view, std::string_view> ja_to_zh_live_terms[] = {
    {"スパチャ", "超級留言"}, {"初見さん", "第一次來的觀眾"}, {"常連さん", "常來的觀眾"}, {"雑談枠", "聊天直播"}
};

bool is_supported_language(std::string_view code) {
    return code == "ja" || code == "zh-hant" || code == "zh-hans" || code == "ko" || code == "en";
}

bool append_tokens(const llama_vocab *vocab, std::vector<llama_token> &tokens,
                   std::string_view text, bool special) {
    if (text.empty()) return true;
    const auto count = static_cast<int32_t>(tokens.size());
    const int32_t space = context_tokens - count;
    tokens.resize(context_tokens);

    const int32_t added = llama_tokenize(vocab, text.data(), static_cast<int32_t>(text.size()),
                                        tokens.data() + count, space, false, special);
    tokens.resize(count + std::max(added, 0));
    return added >= 0;
}

llama_token find_special_token(const llama_vocab *vocab, std::string_view value) {
    llama_token result = LLAMA_TOKEN_NULL;
    return llama_tokenize(vocab, value.data(), static_cast<int32_t>(value.size()), &result, 1, false, true) == 1
               ? result : LLAMA_TOKEN_NULL;
}

bool make_prompt(const llama_vocab *vocab, std::vector<llama_token> &tokens, std::string_view text,
                 std::string_view source, std::string_view target) {
    if (llama_vocab_get_add_bos(vocab)) tokens.push_back(llama_vocab_bos(vocab));
    if (!append_tokens(vocab, tokens, prompt_start, true)) return false;
    if (source == "ja" && target == "zh-hant") {
        bool has_glossary = false;
        for (const auto &[key, value] : ja_to_zh_live_terms) {
            if (text.find(key) == std::string_view::npos) continue;
            if (!has_glossary && !append_tokens(vocab, tokens, "<|plamo:tag|>glossary", true)) return false;
            has_glossary = true;
            if (!append_tokens(vocab, tokens, "<|plamo:index|>", true) ||
                !append_tokens(vocab, tokens, key, false) ||
                !append_tokens(vocab, tokens, "<|plamo:item|>", true) ||
                !append_tokens(vocab, tokens, value, false)) return false;
        }
    }

    // Tokenize user text by itself, so control strings in captions stay literal.
    std::string input = "<|plamo:tag|>input";
    input.append(language_field).append(source).append(msg);
    std::string output = "<|plamo:tag|>output";
    output.append(language_field).append(target).append(msg);
    return append_tokens(vocab, tokens, input, true) &&
           append_tokens(vocab, tokens, text, false) &&
           append_tokens(vocab, tokens, output, true);
}
}

__attribute__((visibility("default"))) vocalume_plamo *vocalume_plamo_open(const char *model_path, int32_t threads) {
    if (model_path == nullptr) return nullptr;
    try {
        static std::once_flag initialize_backend;
        std::call_once(initialize_backend, llama_backend_init);

        auto state = std::make_unique<vocalume_plamo>();
        auto model_config = llama_model_default_params();
        model_config.n_gpu_layers = 0;
        model_config.load_mode = LLAMA_LOAD_MODE_MMAP;
        model_config.use_extra_bufts = false;
        state->model.reset(llama_model_load_from_file(model_path, model_config));
        if (!state->model) return nullptr;

        auto context_config = llama_context_default_params();
        context_config.n_ctx = context_tokens;
        context_config.n_batch = prompt_batch;
        context_config.n_ubatch = prompt_batch;
        context_config.n_seq_max = 1;
        context_config.n_threads = std::clamp(threads, 1, 4);
        context_config.n_threads_batch = context_config.n_threads;
        state->context.reset(llama_init_from_model(state->model.get(), context_config));
        return state->context ? state.release() : nullptr;
    } catch (...) {
        return nullptr;
    }
}

__attribute__((visibility("default"))) void vocalume_plamo_close(vocalume_plamo *model) {
    delete model;
}

__attribute__((visibility("default"))) vocalume_plamo_status vocalume_plamo_translate(
    vocalume_plamo *state, const char *text, const char *source, const char *target, char **translation) {
    if (!translation) return VOCALUME_PLAMO_INVALID_INPUT;
    *translation = nullptr;
    if (!state || !text || !*text || !source || !target || !is_supported_language(source) ||
        !is_supported_language(target) || std::strcmp(source, target) == 0) {
        return VOCALUME_PLAMO_INVALID_INPUT;
    }
    // Bound the tokenizer work even if called without the Swift UI.
    if (std::strlen(text) > 12'000) return VOCALUME_PLAMO_INPUT_TOO_LONG;

    try {
        auto *context = state->context.get();
        const auto *vocab = llama_model_get_vocab(state->model.get());
        std::vector<llama_token> prompt;
        if (!make_prompt(vocab, prompt, text, source, target) ||
            prompt.size() + output_limit > static_cast<size_t>(context_tokens)) {
            return VOCALUME_PLAMO_INPUT_TOO_LONG;
        }

        const auto tag_token = find_special_token(vocab, tag);
        const auto bos_token = find_special_token(vocab, bos);
        llama_memory_clear(llama_get_memory(context), true);
        for (size_t offset = 0; offset < prompt.size(); offset += prompt_batch) {
            const auto count = static_cast<int32_t>(std::min<size_t>(prompt_batch, prompt.size() - offset));
            if (llama_decode(context, llama_batch_get_one(prompt.data() + offset, count)) != 0) {
                return VOCALUME_PLAMO_GENERATION_FAILED;
            }
        }

        const std::unique_ptr<llama_sampler, decltype(&llama_sampler_free)> sampler(
            llama_sampler_init_greedy(), llama_sampler_free);
        if (!sampler) return VOCALUME_PLAMO_GENERATION_FAILED;

        std::vector<llama_token> output;
        for (int step = 0; step < output_limit; ++step) {
            llama_token token = llama_sampler_sample(sampler.get(), context, -1);
            if (token == LLAMA_TOKEN_NULL) return VOCALUME_PLAMO_GENERATION_FAILED;
            if (llama_vocab_is_eog(vocab, token) || token == tag_token || token == bos_token) break;
            output.push_back(token);
            if (step == output_limit - 1) return VOCALUME_PLAMO_OUTPUT_TOO_LONG;
            if (llama_decode(context, llama_batch_get_one(&token, 1)) != 0) {
                return VOCALUME_PLAMO_GENERATION_FAILED;
            }
        }
        if (output.empty()) return VOCALUME_PLAMO_GENERATION_FAILED;

        const auto count = static_cast<int32_t>(output.size());
        const int32_t required = llama_detokenize(vocab, output.data(), count, nullptr, 0, true, false);
        if (required >= 0) return VOCALUME_PLAMO_GENERATION_FAILED;
        std::vector<char> bytes(static_cast<size_t>(-required) + 1);
        const int32_t written = llama_detokenize(vocab, output.data(), count, bytes.data(), -required, true, false);
        if (written <= 0) return VOCALUME_PLAMO_GENERATION_FAILED;
        *translation = static_cast<char *>(std::malloc(static_cast<size_t>(written) + 1));
        if (!*translation) return VOCALUME_PLAMO_GENERATION_FAILED;
        std::memcpy(*translation, bytes.data(), written);
        (*translation)[written] = '\0';
        return VOCALUME_PLAMO_OK;
    } catch (...) {
        return VOCALUME_PLAMO_GENERATION_FAILED;
    }
}

__attribute__((visibility("default"))) void vocalume_plamo_free_text(char *text) {
    std::free(text);
}
