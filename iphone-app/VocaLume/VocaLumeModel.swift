import Foundation
import Observation

enum VocaLanguage: String, CaseIterable, Identifiable {
    case japanese = "ja"
    case traditionalChinese = "zh-hant"
    case korean = "ko"
    case english = "en"

    var id: Self { self }

    var name: String {
        switch self {
        case .japanese: "日本語"
        case .traditionalChinese: "繁體中文"
        case .korean: "한국어"
        case .english: "English"
        }
    }
}

@Observable
@MainActor
final class VocaLumeModel {
    var sourceLanguage: VocaLanguage = .japanese {
        didSet { if oldValue != sourceLanguage { languagesChanged() } }
    }
    var targetLanguage: VocaLanguage = .traditionalChinese {
        didSet { if oldValue != targetLanguage { languagesChanged() } }
    }
    var inputText = "" {
        didSet {
            guard oldValue != inputText else { return }
            if isTranslating { operation?.cancel() }
            translatedText = ""
            errorMessage = nil
        }
    }

    private(set) var translatedText = ""
    private(set) var captionSource = ""
    private(set) var captionTranslation = ""
    private(set) var isTranslating = false
    private(set) var isStartingListening = false
    private(set) var isListening = false
    private(set) var isBusy = false
    private(set) var phase: String?
    private(set) var lastCaptionTime: Duration?
    var errorMessage: String?

    @ObservationIgnored private let store = NativeModelStore()
    @ObservationIgnored private let plamo = NativePLaMo()
    @ObservationIgnored private let haas = HaasInference()
    @ObservationIgnored private let microphone = HaasMicrophone()
    @ObservationIgnored private var operation: Task<Void, Never>?

    func swapLanguages() {
        let previous = sourceLanguage
        sourceLanguage = targetLanguage
        targetLanguage = previous
    }

    func translateText() {
        let text = inputText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard operation == nil, !text.isEmpty, sourceLanguage != targetLanguage else { return }
        guard text.count <= 3_000 else {
            errorMessage = "一次最多翻譯 3,000 字。"
            return
        }
        let source = sourceLanguage
        let target = targetLanguage
        isTranslating = true
        translatedText = ""
        runOperation {
            let model = try await self.savedModel(.plamo)
            self.phase = "正在載入 PLaMo…"
            try await self.plamo.load(modelAt: model)
            try Task.checkCancellation()
            self.phase = "正在翻譯…"
            let result = try await self.plamo.translate(text, from: source.rawValue, to: target.rawValue)
            try Task.checkCancellation()
            self.translatedText = result
        }
    }

    func startListening() {
        guard operation == nil, targetLanguage != .japanese else { return }
        let target = targetLanguage
        isStartingListening = true
        captionSource = ""
        captionTranslation = ""
        lastCaptionTime = nil
        runOperation {
            let haasURL = try await self.savedModel(.haas)
            let plamoURL = try await self.savedModel(.plamo)
            self.phase = "正在載入 Haas-ja…"
            try await self.haas.load(modelURL: haasURL)
            try Task.checkCancellation()
            self.phase = "正在載入 PLaMo…"
            try await self.plamo.load(modelAt: plamoURL)
            try Task.checkCancellation()

            let segments = try await self.microphone.start(onError: { [weak self] error in
                guard let self else { return }
                self.errorMessage = error.localizedDescription
                self.stopListening()
            })
            try Task.checkCancellation()
            self.isStartingListening = false
            self.isListening = true
            self.phase = "Haas-ja 與 PLaMo 已就緒，正在收音。"

            for await samples in segments {
                try Task.checkCancellation()
                let start = ContinuousClock.now
                let recognized = try await self.haas.recognize(samples: samples)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                try Task.checkCancellation()
                guard !recognized.isEmpty else { continue }
                let translated = try await self.plamo.translate(recognized, from: "ja", to: target.rawValue)
                try Task.checkCancellation()
                self.captionSource = recognized
                self.captionTranslation = translated
                self.lastCaptionTime = start.duration(to: .now)
            }
        }
    }

    func stopListening() {
        guard isStartingListening || isListening else { return }
        cancel()
    }

    func cancel() {
        guard let operation else { return }
        operation.cancel()
        microphone.stop()
        phase = "正在停止…"
        isStartingListening = false
        isListening = false
        isTranslating = false
    }

    private func languagesChanged() {
        cancel()
        translatedText = ""
        captionSource = ""
        captionTranslation = ""
        lastCaptionTime = nil
        errorMessage = nil
    }

    private func runOperation(_ work: @escaping @MainActor () async throws -> Void) {
        isBusy = true
        errorMessage = nil
        operation = Task {
            do {
                try await work()
            } catch is CancellationError {
                // An explicit stop preserves the last published caption.
            } catch {
                if !Task.isCancelled { errorMessage = error.localizedDescription }
            }

            microphone.stop()
            await haas.unload()
            await plamo.unload()
            operation = nil
            isBusy = false
            isTranslating = false
            isStartingListening = false
            isListening = false
            phase = nil
        }
    }

    private func savedModel(_ model: NativeModel) async throws -> URL {
        phase = "檢查 \(model.label) 模型檔案…"
        let file = try await store.modelURL(model) { [weak self] in
            await self?.setDownloadPhase(model)
        }
        try Task.checkCancellation()
        return file
    }

    private func setDownloadPhase(_ model: NativeModel) {
        guard !Task.isCancelled else { return }
        let size = Int((Double(model.bytes) / 1_000_000).rounded())
        phase = "正在下載並驗證 \(model.label)（約 \(size) MB）…"
    }
}
