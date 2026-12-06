import Foundation

#if canImport(PlamoNative)
import PlamoNative
#endif

/// Serializes work on one native PLaMo context and keeps it off the main actor.
actor NativePLaMo {
    enum Failure: LocalizedError {
        case runtimeUnavailable
        case modelLoad
        case unsupportedLanguage
        case inputTooLong
        case outputTooLong
        case generationFailed

        var errorDescription: String? {
            switch self {
            case .runtimeUnavailable: "這個測試版本尚未內建 PLaMo 翻譯引擎。"
            case .modelLoad: "PLaMo 模型無法載入，請確認模型檔案完整。"
            case .unsupportedLanguage: "PLaMo 目前不支援這組翻譯語言。"
            case .inputTooLong: "這段文字太長，請分成較短的段落再翻譯。"
            case .outputTooLong: "譯文超過長度上限，請縮短原文再試。"
            case .generationFailed: "PLaMo 無法完成翻譯。"
            }
        }
    }

    #if canImport(PlamoNative)
    private final class Model {
        let handle: OpaquePointer
        let url: URL

        init(handle: OpaquePointer, url: URL) {
            self.handle = handle
            self.url = url
        }

        deinit {
            vocalume_plamo_close(handle)
        }
    }

    private var loaded: Model?
    #endif

    func load(modelAt url: URL) throws {
        try Task.checkCancellation()
        #if canImport(PlamoNative)
        if loaded?.url == url { return }
        // Release the previous model before opening new weights.
        loaded = nil
        guard url.isFileURL else { throw Failure.modelLoad }
        let threads = Int32(min(3, max(1, ProcessInfo.processInfo.activeProcessorCount - 2)))
        guard let handle = vocalume_plamo_open(url.path, threads) else { throw Failure.modelLoad }
        let model = Model(handle: handle, url: url)
        try Task.checkCancellation()
        loaded = model
        #else
        throw Failure.runtimeUnavailable
        #endif
    }

    func translate(_ text: String, from source: String, to target: String) throws -> String {
        try Task.checkCancellation()
        #if canImport(PlamoNative)
        guard let loaded else { throw Failure.modelLoad }
        let sourceCode = Self.languageCode(source)
        let targetCode = Self.languageCode(target)
        guard sourceCode != targetCode else { throw Failure.unsupportedLanguage }
        let input = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if input.isEmpty { return "" }
        guard !input.utf8.contains(0) else { throw Failure.generationFailed }

        var result: UnsafeMutablePointer<CChar>?
        let status = vocalume_plamo_translate(loaded.handle, input, sourceCode, targetCode, &result)
        defer { if let result { vocalume_plamo_free_text(result) } }
        try Task.checkCancellation()

        switch status {
        case VOCALUME_PLAMO_OK:
            guard let result, let decoded = String(validatingCString: result) else {
                throw Failure.generationFailed
            }
            let translation = decoded.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !translation.isEmpty else { throw Failure.generationFailed }
            return translation
        case VOCALUME_PLAMO_INVALID_INPUT: throw Failure.unsupportedLanguage
        case VOCALUME_PLAMO_INPUT_TOO_LONG: throw Failure.inputTooLong
        case VOCALUME_PLAMO_OUTPUT_TOO_LONG: throw Failure.outputTooLong
        default: throw Failure.generationFailed
        }
        #else
        throw Failure.runtimeUnavailable
        #endif
    }

    func unload() {
        #if canImport(PlamoNative)
        loaded = nil
        #endif
    }

    private static func languageCode(_ language: String) -> String {
        switch language.lowercased() {
        case "zh", "zh-tw", "zh-hk": "zh-hant"
        case "zh-cn", "zh-sg": "zh-hans"
        case "ja-jp": "ja"
        case "ko-kr": "ko"
        case "en-us", "en-gb": "en"
        default: language.lowercased()
        }
    }
}
