import Foundation
import HaasNative

/// Serializes access to speech.cpp's model and releases each request before the next phrase.
actor HaasInference {
    private struct Failure: LocalizedError {
        let description: String

        var errorDescription: String? { description }
    }

    private final class LoadedModel {
        let url: URL
        let pointer: OpaquePointer

        init(url: URL, pointer: OpaquePointer) {
            self.url = url
            self.pointer = pointer
        }

        deinit {
            speech_model_free(pointer)
        }
    }

    private var model: LoadedModel?

    func load(modelURL: URL) throws {
        try Task.checkCancellation()
        let modelURL = modelURL.standardizedFileURL
        if model?.url == modelURL { return }
        guard modelURL.isFileURL else {
            throw Failure(description: "Haas-ja 需要使用已下載的本機模型。")
        }

        // Release the previous weights before opening another quantization.
        model = nil
        var parameters: OpaquePointer?
        try check(speech_load_params_new(&parameters), operation: "初始化 Haas-ja")
        defer { speech_load_params_free(parameters) }
        try check(speech_load_params_set_device(parameters, "cpu"), operation: "設定 Haas-ja 裝置")
        try check(speech_load_params_set_threads(parameters, 2), operation: "設定 Haas-ja 執行緒")

        var pointer: OpaquePointer?
        let status = modelURL.withUnsafeFileSystemRepresentation { path in
            speech_model_load(path, parameters, &pointer)
        }
        try check(status, operation: "載入 Haas-ja")
        guard let pointer else {
            throw Failure(description: "Haas-ja 未能開啟模型。")
        }
        let loaded = LoadedModel(url: modelURL, pointer: pointer)
        try Task.checkCancellation()
        model = loaded
    }

    func recognize(samples: [Float], sampleRate: Int = 16_000) throws -> String {
        try Task.checkCancellation()
        guard !samples.isEmpty else { return "" }
        guard let model, let rate = Int32(exactly: sampleRate), rate > 0 else {
            throw Failure(description: "Haas-ja 模型尚未就緒或音訊取樣率無效。")
        }

        var request: OpaquePointer?
        try check(speech_request_new(model.pointer, &request), operation: "準備 Haas-ja 辨識")
        defer { speech_request_free(request) }
        let status = samples.withUnsafeBufferPointer { audio in
            speech_request_set_audio(request, audio.baseAddress, audio.count, rate)
        }
        try check(status, operation: "送入 Haas-ja 音訊")
        try check(speech_transcribe(request), operation: "執行 Haas-ja 辨識")
        try Task.checkCancellation()
        guard let result = speech_request_result(request), let text = speech_result_text(result) else {
            throw Failure(description: "Haas-ja 沒有回傳辨識結果。")
        }
        return String(cString: text).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func unload() {
        model = nil
    }

    private func check(_ status: speech_status, operation: String) throws {
        guard status != SPEECH_OK else { return }
        if status == SPEECH_CANCELLED { throw CancellationError() }
        let message = speech_last_error().map { String(cString: $0) } ?? String(status.rawValue)
        throw Failure(description: "\(operation)失敗（\(message)）")
    }
}
