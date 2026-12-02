import CryptoKit
import Foundation

enum NativeModel: CaseIterable, Sendable {
    case plamo, haas

    var label: String {
        switch self {
        case .plamo: "PLaMo 3 Translate 0.8B"
        case .haas: "Haas-ja"
        }
    }

    var filename: String {
        switch self {
        case .plamo: "plamo-3-translate-0.8b-Q4_K_M.gguf"
        case .haas: "Haas-616M-ja-v1.0-Q4_K.gguf"
        }
    }

    var downloadURL: URL {
        let base: String
        switch self {
        case .plamo:
            base = "https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF/resolve/7de4409f84a9d70e3a5e87b81e84883d49f77b58/"
        case .haas:
            base = "https://huggingface.co/sakasegawa/Haas-ja-v1.0-GGUF/resolve/6b965d5007ba780585de51549d57a8c1c0d67c7e/"
        }
        return URL(string: base)!.appendingPathComponent(filename)
    }

    var bytes: Int64 {
        switch self {
        case .plamo: 573_126_848
        case .haas: 351_901_216
        }
    }

    var sha256: String {
        switch self {
        case .plamo: "70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6"
        case .haas: "d24d53f29b75214a933ff482b0de1217e0a800f4118cca39ad6cf03609a89d6f"
        }
    }
}

actor NativeModelStore {
    enum ModelError: LocalizedError {
        case failedDownload(NativeModel, Int)
        case invalidModel(NativeModel)

        var errorDescription: String? {
            switch self {
            case let .failedDownload(model, status):
                "\(model.label) 下載失敗（HTTP \(status)）。"
            case let .invalidModel(model):
                "\(model.label) 模型檔案不完整，請再試一次。"
            }
        }
    }

    private let directoryOverride: URL?

    init(directory: URL? = nil) {
        directoryOverride = directory
    }

    func modelURL(_ model: NativeModel, onDownload: @Sendable () async -> Void) async throws -> URL {
        let files = FileManager.default
        let directory = try directoryOverride ?? files.url(for: .applicationSupportDirectory,
            in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("NativeModels", isDirectory: true)
        try files.createDirectory(at: directory, withIntermediateDirectories: true)
        var cacheDirectory = directory
        var resources = URLResourceValues()
        resources.isExcludedFromBackup = true
        try cacheDirectory.setResourceValues(resources)

        let destination = directory.appendingPathComponent(model.filename)
        if isStored(model, at: destination) { return destination }

        await onDownload()
        try Task.checkCancellation()
        let (temporary, response) = try await URLSession.shared.download(from: model.downloadURL)
        defer { try? files.removeItem(at: temporary) }
        guard let response = response as? HTTPURLResponse, response.statusCode == 200 else {
            throw ModelError.failedDownload(model, (response as? HTTPURLResponse)?.statusCode ?? 0)
        }
        guard isStored(model, at: temporary), try digest(of: temporary) == model.sha256 else {
            throw ModelError.invalidModel(model)
        }
        try Task.checkCancellation()
        if isStored(model, at: destination) { return destination }
        if files.fileExists(atPath: destination.path) { try files.removeItem(at: destination) }
        try files.moveItem(at: temporary, to: destination)
        return destination
    }

    private func isStored(_ model: NativeModel, at url: URL) -> Bool {
        guard let values = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
              values.isRegularFile == true, let size = values.fileSize else { return false }
        return Int64(size) == model.bytes
    }

    private func digest(of url: URL) throws -> String {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        var sha = SHA256()
        while let chunk = try file.read(upToCount: 1024 * 1024), !chunk.isEmpty {
            try Task.checkCancellation()
            sha.update(data: chunk)
        }
        return sha.finalize().map { String(format: "%02x", $0) }.joined()
    }
}
