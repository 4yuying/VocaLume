import AVFoundation
import Foundation

/// Records short phrases as mono 16 kHz Float32 audio for local Haas-ja inference.
@MainActor
final class HaasMicrophone {
    private enum Failure: LocalizedError {
        case microphoneDenied
        case microphoneUnavailable
        case interrupted
        case conversionFailed

        var errorDescription: String? {
            switch self {
            case .microphoneDenied: "請在 iPhone 設定中允許 VocaLume 使用麥克風。"
            case .microphoneUnavailable: "目前無法使用麥克風，請檢查音訊輸入。"
            case .interrupted: "麥克風已中斷，請重新開始字幕。"
            case .conversionFailed: "無法轉換麥克風音訊，請重新開始字幕。"
            }
        }
    }

    private var engine: AVAudioEngine?
    private var tapNode: AVAudioInputNode?
    private var stream: AsyncStream<[Float]>.Continuation?
    private var interruptionObserver: NSObjectProtocol?
    private var startID: UUID?
    private var ownsAudioSession = false

    func start(onError: @escaping @MainActor (Error) -> Void) async throws -> AsyncStream<[Float]> {
        stop()
        let id = UUID()
        startID = id
        do {
            let allowed = await AVAudioApplication.requestRecordPermission()
            try Task.checkCancellation()
            guard startID == id else { throw CancellationError() }
            guard allowed else { throw Failure.microphoneDenied }

            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .mixWithOthers])
            try session.setActive(true)
            ownsAudioSession = true

            let engine = AVAudioEngine()
            self.engine = engine
            let node = engine.inputNode
            let format = node.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0,
                  let outputFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000,
                                                   channels: 1, interleaved: false),
                  let converter = AVAudioConverter(from: format, to: outputFormat) else {
                throw Failure.microphoneUnavailable
            }

            let (phrases, continuation) = AsyncStream<[Float]>.makeStream(bufferingPolicy: .bufferingNewest(2))
            stream = continuation
            let receiveFailure: @Sendable (Failure) -> Void = { [weak self] failure in
                Task { @MainActor [weak self] in
                    guard let self, self.startID == id else { return }
                    self.stop()
                    onError(failure)
                }
            }
            let accumulator = PhraseAccumulator(converter: converter, outputFormat: outputFormat,
                                                continuation: continuation, fail: receiveFailure)
            let consume: @Sendable (AVAudioPCMBuffer, AVAudioTime) -> Void = { buffer, _ in
                accumulator.append(buffer)
            }
            node.installTap(onBus: 0, bufferSize: 1024, format: format, block: consume)
            tapNode = node

            interruptionObserver = NotificationCenter.default.addObserver(
                forName: AVAudioSession.interruptionNotification, object: session, queue: nil
            ) { notification in
                guard notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt ==
                    AVAudioSession.InterruptionType.began.rawValue else { return }
                receiveFailure(.interrupted)
            }

            engine.prepare()
            try engine.start()
            return phrases
        } catch {
            if startID == id { stop() }
            throw error
        }
    }

    func stop() {
        startID = nil
        engine?.stop()
        tapNode?.removeTap(onBus: 0)
        tapNode = nil
        engine = nil
        stream?.finish()
        stream = nil
        if let interruptionObserver {
            NotificationCenter.default.removeObserver(interruptionObserver)
            self.interruptionObserver = nil
        }
        if ownsAudioSession {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            ownsAudioSession = false
        }
    }

    // Owned by the serial AVAudioEngine tap. No input is retained on disk.
    private final class PhraseAccumulator: @unchecked Sendable {
        private final class InputBuffer: @unchecked Sendable {
            var buffer: AVAudioPCMBuffer?
            init(_ buffer: AVAudioPCMBuffer) { self.buffer = buffer }
        }

        private let converter: AVAudioConverter
        private let outputFormat: AVAudioFormat
        private let continuation: AsyncStream<[Float]>.Continuation
        private let fail: @Sendable (Failure) -> Void
        private var output: AVAudioPCMBuffer?
        private var preRoll: [Float] = []
        private var phrase: [Float] = []
        private var voicedSamples = 0
        private var quietSamples = 0
        private var failed = false

        init(converter: AVAudioConverter, outputFormat: AVAudioFormat,
             continuation: AsyncStream<[Float]>.Continuation, fail: @escaping @Sendable (Failure) -> Void) {
            self.converter = converter
            self.outputFormat = outputFormat
            self.continuation = continuation
            self.fail = fail
        }

        func append(_ input: AVAudioPCMBuffer) {
            guard !failed, input.frameLength > 0 else { return }
            let capacity = AVAudioFrameCount(ceil(Double(input.frameLength) *
                                                 outputFormat.sampleRate / input.format.sampleRate)) + 32
            if (output?.frameCapacity ?? 0) < capacity {
                output = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: capacity)
            }
            guard let output else { reportFailure(); return }
            output.frameLength = 0
            let pending = InputBuffer(input)
            var error: NSError?
            let status = converter.convert(to: output, error: &error) { _, status in
                guard let buffer = pending.buffer else {
                    status.pointee = .noDataNow
                    return nil
                }
                pending.buffer = nil
                status.pointee = .haveData
                return buffer
            }
            guard status != .error, error == nil else { reportFailure(); return }
            guard let channel = output.floatChannelData?.pointee, output.frameLength > 0 else { return }
            consume(UnsafeBufferPointer(start: channel, count: Int(output.frameLength)))
        }

        private func reportFailure() {
            failed = true
            fail(.conversionFailed)
        }

        private func consume(_ samples: UnsafeBufferPointer<Float>) {
            let power = samples.reduce(Float.zero) { $0 + $1 * $1 } / Float(samples.count)
            let voiced = power >= 0.00004
            if phrase.isEmpty {
                if !voiced {
                    preRoll.append(contentsOf: samples)
                    if preRoll.count > 3_200 { preRoll.removeFirst(preRoll.count - 3_200) }
                    return
                }
                phrase = preRoll
                preRoll.removeAll()
            }
            phrase.append(contentsOf: samples)
            if voiced {
                voicedSamples += samples.count
                quietSamples = 0
            } else {
                quietSamples += samples.count
            }
            if quietSamples >= 8_000 || phrase.count >= 64_000 {
                if voicedSamples >= 3_200 { continuation.yield(phrase) }
                phrase.removeAll()
                voicedSamples = 0
                quietSamples = 0
            }
        }
    }
}
