import AVFoundation
import CoreAudio
import Foundation
import Speech

@MainActor
final class LiveSpeechRecognizer {
    struct Transcript: Sendable {
        let text: String
        let isFinal: Bool
    }

    private enum SpeechFailure: LocalizedError {
        case microphoneDenied
        case speechDenied
        case localLanguageUnavailable
        case speechUnavailable
        case microphoneUnavailable
        case interrupted
        case missingSpeechAssets

        var errorDescription: String? {
            switch self {
            case .microphoneDenied: "請在 iPhone 設定中允許 VocaLume 使用麥克風。"
            case .speechDenied: "請在 iPhone 設定中允許 VocaLume 使用語音辨識。"
            case .localLanguageUnavailable: "這台裝置目前無法在本機辨識所選語言。"
            case .speechUnavailable: "語音辨識目前無法使用，請稍後重試。"
            case .microphoneUnavailable: "目前無法使用麥克風，請檢查音訊輸入。"
            case .interrupted: "麥克風已中斷，請重新開始字幕。"
            case .missingSpeechAssets: "iPhone 尚未備妥這個語言的語音資源。請在「設定 → 一般 → 鍵盤」確認已啟用聽寫，並下載所選語言。"
            }
        }
    }

    private let input = AudioInput()
    private var engine: AVAudioEngine?
    private var tapNode: AVAudioInputNode?
    private var ownsAudioSession = false
    private var interruptionObserver: NSObjectProtocol?
    private var recognizer: SFSpeechRecognizer?
    private var recognitionTask: SFSpeechRecognitionTask?
    private var startID: UUID?
    private var segmentID: UUID?
    private var isFinishing = false
    private var latestText = ""
    private var consecutiveSpeechFailures = 0
    private var phrasePause: Task<Void, Never>?
    private var segmentDeadline: Task<Void, Never>?
    private var nextSegment: Task<Void, Never>?
    private var onTranscript: (@MainActor (Transcript) -> Void)?
    private var onError: (@MainActor (Error) -> Void)?

    func start(
        locale: Locale,
        onTranscript: @escaping @MainActor (Transcript) -> Void,
        onError: @escaping @MainActor (Error) -> Void
    ) async throws {
        stop()
        let id = UUID()
        startID = id
        do {
            let microphoneAllowed = await AVAudioApplication.requestRecordPermission()
            try checkStart(id)
            guard microphoneAllowed else { throw SpeechFailure.microphoneDenied }

            let speechAllowed = await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { status in
                    continuation.resume(returning: status == .authorized)
                }
            }
            try checkStart(id)
            guard speechAllowed else { throw SpeechFailure.speechDenied }
            guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.supportsOnDeviceRecognition else {
                throw SpeechFailure.localLanguageUnavailable
            }
            guard recognizer.isAvailable else { throw SpeechFailure.speechUnavailable }
            self.recognizer = recognizer
            self.onTranscript = onTranscript
            self.onError = onError

            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .default)
            try session.setActive(true)
            ownsAudioSession = true

            let engine = AVAudioEngine()
            self.engine = engine
            let node = engine.inputNode
            let format = node.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else { throw SpeechFailure.microphoneUnavailable }
            let forward: @Sendable (AVAudioPCMBuffer, AVAudioTime) -> Void = { [input] buffer, _ in
                input.append(buffer)
            }
            node.installTap(onBus: 0, bufferSize: 1024, format: format, block: forward)
            tapNode = node
            try beginSegment()
            engine.prepare()
            try engine.start()

            interruptionObserver = NotificationCenter.default.addObserver(
                forName: AVAudioSession.interruptionNotification,
                object: session,
                queue: nil
            ) { [weak self] notification in
                let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                guard type == AVAudioSession.InterruptionType.began.rawValue else { return }
                Task { @MainActor [weak self] in
                    guard self?.startID == id else { return }
                    self?.fail(SpeechFailure.interrupted)
                }
            }
        } catch {
            if startID == id { stop() }
            throw error
        }
    }

    func stop() {
        startID = nil
        nextSegment?.cancel()
        nextSegment = nil
        resetSegment()
        engine?.stop()
        tapNode?.removeTap(onBus: 0)
        tapNode = nil
        engine = nil
        recognizer = nil
        consecutiveSpeechFailures = 0
        if let interruptionObserver {
            NotificationCenter.default.removeObserver(interruptionObserver)
            self.interruptionObserver = nil
        }
        if ownsAudioSession {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            ownsAudioSession = false
        }
        onTranscript = nil
        onError = nil
    }

    private func checkStart(_ id: UUID) throws {
        try Task.checkCancellation()
        guard startID == id else { throw CancellationError() }
    }

    private func beginSegment() throws {
        guard let recognizer else { throw SpeechFailure.speechUnavailable }
        guard recognizer.supportsOnDeviceRecognition else { throw SpeechFailure.localLanguageUnavailable }
        guard recognizer.isAvailable else { throw SpeechFailure.speechUnavailable }
        let id = UUID()
        segmentID = id
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.taskHint = .dictation
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        let handleResult: @Sendable (SFSpeechRecognitionResult?, Error?) -> Void = { [weak self] result, error in
            let text = result?.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
            let isFinal = result?.isFinal == true
            Task { @MainActor [weak self] in
                self?.receive(text: text, isFinal: isFinal, error: error, id: id)
            }
        }
        recognitionTask = recognizer.recognitionTask(with: request, resultHandler: handleResult)
        input.replace(with: request)
        segmentDeadline = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(16)) } catch { return }
            self?.finishSegment(id)
        }
    }

    private func receive(text: String?, isFinal: Bool, error: Error?, id: UUID) {
        guard segmentID == id else { return }
        if let text, !text.isEmpty, text != latestText {
            latestText = text
            consecutiveSpeechFailures = 0
            if !isFinal { onTranscript?(Transcript(text: text, isFinal: false)) }
            guard segmentID == id else { return }
            if !isFinal, !isFinishing {
                phrasePause?.cancel()
                phrasePause = Task { [weak self] in
                    do { try await Task.sleep(for: .milliseconds(1150)) } catch { return }
                    self?.finishSegment(id)
                }
            }
        }
        if isFinal {
            deliverAndContinue()
        } else if let error {
            let failure = error as NSError
            if failure.domain == "kAFAssistantErrorDomain", failure.code == 1110 {
                deliverAndContinue()
            } else if failure.domain == "kAFAssistantErrorDomain",
                      [1100, 1101, 1107].contains(failure.code),
                      consecutiveSpeechFailures < 2 {
                consecutiveSpeechFailures += 1
                deliverAndContinue(after: .milliseconds(350))
            } else if failure.domain == "kLSRErrorDomain", failure.code == 102 || failure.code == 201 {
                fail(SpeechFailure.missingSpeechAssets)
            } else {
                fail(error)
            }
        }
    }

    private func finishSegment(_ id: UUID) {
        guard segmentID == id, !isFinishing else { return }
        isFinishing = true
        phrasePause?.cancel()
        segmentDeadline?.cancel()
        input.replace(with: nil, keepAudioForNextSegment: true)
        recognitionTask?.finish()
        segmentDeadline = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(650)) } catch { return }
            guard let self, self.segmentID == id else { return }
            self.deliverAndContinue()
        }
    }

    private func deliverAndContinue(after delay: Duration = .milliseconds(80)) {
        guard let id = startID else { return }
        let text = latestText
        resetSegment(keepAudioForNextSegment: true)
        if !text.isEmpty { onTranscript?(Transcript(text: text, isFinal: true)) }
        guard startID == id else { return }
        nextSegment = Task { [weak self] in
            do { try await Task.sleep(for: delay) } catch { return }
            guard let self, self.startID == id else { return }
            do {
                try self.beginSegment()
            } catch {
                self.fail(error)
            }
        }
    }

    private func resetSegment(keepAudioForNextSegment: Bool = false) {
        segmentID = nil
        isFinishing = false
        latestText = ""
        phrasePause?.cancel()
        phrasePause = nil
        segmentDeadline?.cancel()
        segmentDeadline = nil
        input.replace(with: nil, keepAudioForNextSegment: keepAudioForNextSegment)
        recognitionTask?.cancel()
        recognitionTask = nil
    }

    private func fail(_ error: Error) {
        let callback = onError
        stop()
        callback?(error)
    }

    // The tap runs outside the main actor and always sees the current request.
    // Audio is used for recognition only and is never written to disk.
    private final class AudioInput: @unchecked Sendable {
        private let lock = NSLock()
        private var request: SFSpeechAudioBufferRecognitionRequest?
        private var keepAudioForNextSegment = false
        private var pending: [AVAudioPCMBuffer] = []

        func append(_ buffer: AVAudioPCMBuffer) {
            lock.withLock {
                if let request {
                    request.append(buffer)
                } else if keepAudioForNextSegment, let ownedBuffer = Self.copy(buffer) {
                    if pending.count == 48 { pending.removeFirst() }
                    pending.append(ownedBuffer)
                }
            }
        }

        func replace(with replacement: SFSpeechAudioBufferRecognitionRequest?, keepAudioForNextSegment: Bool = false) {
            lock.withLock {
                request?.endAudio()
                request = replacement
                self.keepAudioForNextSegment = keepAudioForNextSegment
                if !keepAudioForNextSegment {
                    if let replacement {
                        for buffer in pending { replacement.append(buffer) }
                    }
                    pending.removeAll(keepingCapacity: true)
                }
            }
        }

        // A tap buffer's storage belongs to the engine. Preserve only the
        // rollover audio by copying it while the tap still owns the read.
        private static func copy(_ original: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
            guard original.frameLength > 0,
                  let result = AVAudioPCMBuffer(pcmFormat: original.format, frameCapacity: original.frameLength) else {
                return nil
            }
            result.frameLength = original.frameLength
            // audioBufferList describes frameLength. The mutable variant describes frameCapacity.
            let source = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: original.audioBufferList))
            let destination = UnsafeMutableAudioBufferListPointer(result.mutableAudioBufferList)
            for (input, output) in zip(source, destination) {
                guard let from = input.mData, let to = output.mData,
                      input.mDataByteSize <= output.mDataByteSize else { return nil }
                to.copyMemory(from: from, byteCount: Int(input.mDataByteSize))
            }
            return result
        }
    }
}
