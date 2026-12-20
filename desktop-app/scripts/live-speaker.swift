// Small-window speaker embeddings using the installed FluidAudio Core ML models.
// The process and centroids belong to one capture session. No voice data is saved.
import Foundation
import CoreML

private enum Failure: Error { case invalidOutput }
private final class LiveSpeakers {
    let fbank: MLModel
    let embedding: MLModel
    // Requests are serialized on stdin. Refill the two fixed Core ML inputs
    // on each pass, including the full tiled tail and every weight.
    let input = try? MLMultiArray(shape: [1, 1, 160000], dataType: .float32)
    let weights = try? MLMultiArray(shape: [1, 589], dataType: .float32)
    var people = [[Float]]()
    // A small set of recent, accepted voices covers changes in microphone
    // distance. Only strong matches to an exemplar can override the centroid.
    var examples = [[[Float]]]()
    // Keep unmatched voices private until corroborated by a different cue.
    // There are no labels assigned to provisional clusters.
    var pending = [(vector: [Float], cue: Int, brief: Bool)]()
    var cue = 0
    var limit: Float = 0.38

    init(_ root: URL) throws {
        let config = MLModelConfiguration()
        if #available(macOS 13.0, *) { config.computeUnits = .cpuAndNeuralEngine }
        fbank = try MLModel(contentsOf: root.appendingPathComponent("FBank.mlmodelc"), configuration: config)
        embedding = try MLModel(contentsOf: root.appendingPathComponent("Embedding.mlmodelc"), configuration: config)
    }

    private func normalized(_ vector: [Float]) throws -> [Float] {
        let norm = sqrt(vector.reduce(0) { $0 + $1 * $1 })
        guard norm.isFinite, norm > 0.00001 else { throw Failure.invalidOutput }
        return vector.map { $0 / norm }
    }

    private func measure(_ data: Data) throws -> ([Float], Int)? {
        guard let input = input, let weights = weights else { throw Failure.invalidOutput }
        let ptr = input.dataPointer.assumingMemoryBound(to: Float.self)
        let count = data.count / 4
        data.copyBytes(to: UnsafeMutableRawBufferPointer(start: ptr, count: data.count))
        var energy = [Float]()
        for frame in 0..<(count / 320) {
            var power: Float = 0
            for i in 0..<320 { let x = ptr[frame * 320 + i]; power += x * x }
            energy.append(power / 320)
        }
        let cutoff = max(0.000004, (energy.max() ?? 0) * 0.003)
        let voiced = energy.filter { $0 > cutoff }.count
        guard voiced >= 30 else { return nil }
        // The front end expects ten seconds. Tile only this cue to avoid
        // biasing mean normalization with silence or a previous speaker.
        for i in count..<160000 { ptr[i] = ptr[i % count] }
        let features = try fbank.prediction(from: MLDictionaryFeatureProvider(dictionary: ["audio": input]))
        guard let bank = features.featureValue(for: "fbank_features")?.multiArrayValue else { throw Failure.invalidOutput }
        for i in 0..<589 {
            let frame = ((i * 160000 / 589) % count) / 320
            weights[i] = energy[min(frame, energy.count - 1)] > cutoff ? 1 : 0
        }
        let output = try embedding.prediction(from: MLDictionaryFeatureProvider(dictionary: ["fbank_features": bank, "weights": weights]))
        guard let values = output.featureValue(for: "embedding")?.multiArrayValue, values.count > 1 else { throw Failure.invalidOutput }
        let vector = try normalized((0..<values.count).map { values[$0].floatValue })
        return (vector, voiced)
    }

    private func similarity(_ a: [Float], _ b: [Float]) -> Float {
        zip(a, b).reduce(Float(0)) { $0 + $1.0 * $1.1 }
    }

    // A quiet remote mic can resemble the host slightly. Compare the
    // agreement between separate halves against their strongest host
    // match, instead of rejecting the whole turn at a fixed low score.
    private func separateVoice(_ a: [Float], _ b: [Float]) -> Bool {
        guard people.count == 1 else { return false }
        let agreement = similarity(a, b)
        let rival = max(similarity(a, people[0]), similarity(b, people[0]))
        return agreement >= max(0.44, limit + 0.06) &&
            rival < limit - 0.17 && agreement - rival >= 0.25
    }

    func identify(_ data: Data) throws -> [String: Any] {
        guard data.count >= 14400 * 4, data.count <= 160000 * 4, data.count % 4 == 0 else { return [:] }
        let count = data.count / 4
        guard let (vector, voiced) = try autoreleasepool(invoking: { try measure(data) }) else { return [:] }
        // A single high VAD run can contain an uninterrupted hand-off. A
        // blended embedding must not seed a new person or pull two centroids
        // together. Check the ends independently, without retaining audio.
        var stable = true
        var independent = false
        if count >= 35200 {
            let width = min(count / 2, 24000) * 4
            let left = try autoreleasepool { try measure(data.prefix(width)) }
            let right = try autoreleasepool { try measure(data.suffix(width)) }
            if let (a, _) = left, let (b, _) = right {
                let agreement = self.similarity(a, b)
                guard agreement >= max(0.18, limit - 0.17) else { return [:] }
                func owner(_ voice: [Float]) -> Int? {
                    let list = people.enumerated().map { ($0.offset, self.similarity(voice, $0.element)) }.sorted { $0.1 > $1.1 }
                    guard let best = list.first, best.1 >= limit + 0.04,
                          list.count == 1 || best.1 - list[1].1 >= 0.08 else { return nil }
                    return best.0
                }
                let first = owner(a), last = owner(b)
                if let first = first, let last = last, first != last { return [:] }
                // An unrecognised ending can be a remote teammate under
                // the foreground. Don't learn from a disputed hand-off.
                stable = agreement >= limit - 0.02 && first == last
                if people.count == 1 {
                    independent = separateVoice(a, b)
                }
            } else {
                stable = false
            }
        }
        let scores = people.enumerated().map { (index, prototype) in
            let main = zip(vector, prototype).reduce(Float(0)) { $0 + $1.0 * $1.1 }
            var score = main
            var matching = [Float]()
            for previous in examples[index] {
                let recent = zip(vector, previous).reduce(Float(0)) { $0 + $1.0 * $1.1 }
                // Anchor the initial timbre even after a long conversation.
                if recent > 0.68 || (main >= limit - 0.04 && recent >= max(0.55, limit + 0.15)) {
                    score = max(score, recent)
                }
                if recent >= limit + 0.08 { matching.append(recent) }
            }
            // Two independent strong examples can recover an earlier timbre.
            // An isolated weak match must never pull two speakers together.
            if matching.count >= 2 && main >= limit - 0.06 {
                score = max(score, matching.sorted(by: >)[1])
            }
            return (index, score)
        }.sorted { $0.1 > $1.1 }
        cue += 1
        pending.removeAll { cue - $0.cue > 18 }
        // A soft reply can identify an existing speaker. Never use its
        // padding or low-energy tail to seed or update a voice profile.
        let short = count < 16000 || voiced < 40
        let index: Int
        var similarity: Float = -1
        var learn = false
        // A dense short burst has too little audio to compare independent
        // halves. Even with a clear dominant speaker, substantial support
        // for a second known voice makes a single owner unsafe. Neither
        // update a centroid nor add a candidate while ownership is unclear.
        if scores.count > 1 && count < 28800 && voiced * 320 >= count * 9 / 10 &&
            scores[1].1 >= max(0.20, limit * 0.55) { return [:] }
        if let best = scores.first, best.1 >= limit {
            if (short || !stable) && best.1 < max(0.55, limit + 0.14) { return [:] }
            if scores.count == 1 && best.1 < limit + 0.06 { return [:] }
            guard scores.count == 1 || best.1 - scores[1].1 >= (short || !stable ? 0.15 : 0.10) else { return [:] }
            // With two enrolled talkers a short, dense radio exchange can
            // score as the louder voice. Check partially overlapping ends
            // before assigning it. Do not form new profiles from the cuts.
            if scores.count > 1 && count >= 20800 && count < 35200 && voiced * 320 >= count * 4 / 5 {
                let width = max(14400, count * 2 / 3) * 4
                for part in [data.prefix(width), data.suffix(width)] {
                    if let (sample, _) = try autoreleasepool(invoking: { try measure(part) }) {
                        let owner = self.similarity(sample, people[best.0])
                        let other = people.indices.filter { $0 != best.0 }
                            .map { self.similarity(sample, people[$0]) }.max() ?? -1
                        if other >= limit - 0.04 && owner - other < 0.12 { return [:] }
                        if owner < limit { stable = false }
                    }
                }
            }
            index = best.0
            similarity = best.1
            let margin = scores.count == 1 ? Float(1) : best.1 - scores[1].1
            learn = stable && !short && best.1 >= limit + 0.15 && margin >= 0.16
            if learn {
                people[index] = try normalized(zip(people[index], vector).map { $0 * 0.85 + $1 * 0.15 })
            }
        } else {
            // A short radio turn cannot create an identity alone. Keep its
            // vector only for a second independent, strongly matching turn
            // that is also well separated from all known voices.
            // A third identity in a known conversation should not be
            // created from consecutive cuts of the same dense mixture.
            let brief = short || voiced < 42 || (people.count >= 2 && count < 28800)
            guard stable, people.count < 8, (scores.first?.1 ?? -1) < limit - 0.07 else { return [:] }
            if brief && (people.isEmpty || voiced < 34 || (scores.first?.1 ?? 1) >= limit - 0.17) { return [:] }
            // An established foreground speaker with multiple consistent
            // examples is a useful negative reference for the first remote
            // speaker. Do not use this shortcut for further clusters.
            var distinct = !brief && people.count == 1 && examples[0].count >= 2 &&
                count >= 16800 && voiced >= 44 && (scores.first?.1 ?? 1) < min(0.13, limit - 0.24)
            // With sparse dialogue the first player may have only one
            // clean example. Compare two disjoint halves of a new turn.
            // Each must be unlike the owner and agree with the other half.
            if !distinct && !brief && people.count == 1 &&
                count >= 28800 && voiced >= 70 &&
                (scores.first?.1 ?? 1) < min(0.18, limit - 0.20) {
                if count >= 35200 { distinct = independent } else {
                    let width = (count / 2) * 4
                    if let (a, left) = try autoreleasepool(invoking: { try measure(data.prefix(width)) }),
                       let (b, right) = try autoreleasepool(invoking: { try measure(data.suffix(width)) }),
                       min(left, right) >= 34 {
                        distinct = separateVoice(a, b)
                    }
                }
            }
            var seed = vector
            if !people.isEmpty && !distinct {
                let candidates = pending.enumerated().map { (offset, entry) -> (Int, Float) in
                    let score = zip(vector, entry.vector).reduce(Float(0)) { $0 + $1.0 * $1.1 }
                    if brief || entry.brief {
                        // Avoid matching two overlapping cuts of the same syllable.
                        guard cue - entry.cue >= 2, score >= max(0.57, limit + 0.16),
                              (scores.first?.1 ?? 1) < limit - 0.17 else { return (offset, -1) }
                    }
                    return (offset, score)
                }
                guard let match = candidates.max(by: { $0.1 < $1.1 }), match.1 >= limit + 0.06 else {
                    if pending.count >= 8 { pending.removeFirst() }
                    pending.append((vector, cue, brief))
                    return [:]
                }
                similarity = match.1
                let prior = pending.remove(at: match.0)
                seed = try normalized(zip(prior.vector, vector).map { $0 + $1 })
            }
            index = people.count
            // Other pending cuts may belong to the person just enrolled.
            // They cannot serve as evidence for creating another ID.
            pending.removeAll { self.similarity(seed, $0.vector) >= limit }
            people.append(seed)
            examples.append([])
            learn = true
        }
        if learn {
            if examples[index].count >= 4 { examples[index].remove(at: 1) }
            examples[index].append(vector)
        }
        // The score is a similarity, not a calibrated probability.
        return ["speakerIndex": index, "speakerLabel": "Speaker \(index + 1)", "similarity": similarity]
    }
}

private var session: LiveSpeakers?
while let line = readLine() {
    guard let json = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
          let action = json["action"] as? String else { continue }
    var reply = [String: Any]()
    do {
        if action == "init", let path = json["modelRoot"] as? String {
            session = try LiveSpeakers(URL(fileURLWithPath: path))
            if let threshold = json["threshold"] as? NSNumber {
                session?.limit = max(0.22, min(0.6, threshold.floatValue - 0.22))
            }
            reply["status"] = "ready"
        } else if action == "diarize", let bytes = json["pcm"] as? String, let data = Data(base64Encoded: bytes) {
            reply = try session?.identify(data) ?? [:]
            if reply["speakerIndex"] == nil { reply["speakerLabel"] = NSNull() }
        } else if action == "dispose" {
            session = nil
            reply["status"] = "disposed"
        } else { reply["error"] = "Invalid live speaker request" }
    } catch { reply["error"] = "Live speaker analysis failed: \(error.localizedDescription)" }
    reply["_reqId"] = json["_reqId"]
    if let result = try? JSONSerialization.data(withJSONObject: reply) {
        FileHandle.standardOutput.write(result + Data([10]))
    }
    if action == "dispose" { break }
}
