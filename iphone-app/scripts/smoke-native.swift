import AVFoundation
import Foundation

@main
enum NativeSmoke {
    enum Failure: Error {
        case usage, unsupportedAudio, expectedJapanese(String), expectedTranslation(String)
    }

    static func main() async throws {
        let args = CommandLine.arguments
        guard args.count == 4 else { throw Failure.usage }
        let haas = HaasInference()
        let plamo = NativePLaMo()
        let samples = try readAudio(URL(fileURLWithPath: args[3]))
        let started = ContinuousClock.now

        try await haas.load(modelURL: URL(fileURLWithPath: args[1]))
        let haasReady = ContinuousClock.now
        try await plamo.load(modelAt: URL(fileURLWithPath: args[2]))
        let bothReady = ContinuousClock.now

        for run in 1...3 {
            let recognitionStarted = ContinuousClock.now
            let japanese = try await haas.recognize(samples: samples)
            let recognized = ContinuousClock.now
            guard japanese.contains("こんにちは"), japanese.contains("魚") else {
                throw Failure.expectedJapanese(japanese)
            }
            let chinese = try await plamo.translate(japanese, from: "ja", to: "zh-hant")
            let translated = ContinuousClock.now
            guard chinese != japanese, chinese.contains("魚"), chinese.contains("遊戲") else {
                throw Failure.expectedTranslation(chinese)
            }
            print("Run \(run): \(recognitionStarted.duration(to: recognized)) ASR, \(recognized.duration(to: translated)) translation")
            print("\(japanese)\n\(chinese)")
        }

        let sample = try await plamo.translate("スパチャありがとうございます！", from: "ja", to: "zh-hant")
        guard sample.contains("超級留言") else { throw Failure.expectedTranslation(sample) }
        print("Haas load: \(started.duration(to: haasReady)); PLaMo load: \(haasReady.duration(to: bothReady))")
        print("Super Chat: \(sample)")
        await plamo.unload()
        await haas.unload()
    }

    static func readAudio(_ url: URL) throws -> [Float] {
        let file = try AVAudioFile(forReading: url, commonFormat: .pcmFormatFloat32, interleaved: false)
        let format = file.processingFormat
        guard format.sampleRate == 16_000, format.channelCount == 1,
              let length = AVAudioFrameCount(exactly: file.length),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: length) else {
            throw Failure.unsupportedAudio
        }
        try file.read(into: buffer)
        guard let channel = buffer.floatChannelData?.pointee else { throw Failure.unsupportedAudio }
        return Array(UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
    }
}
