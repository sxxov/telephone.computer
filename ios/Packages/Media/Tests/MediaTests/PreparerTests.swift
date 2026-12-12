import AVFoundation
import CoreClient
import Foundation
import ImageIO
import Media
import Testing
import UniformTypeIdentifiers

/// The preparer over small fixtures, each against a chat that takes it and chats that do not: what it hands over is
/// what the chat takes, re-read from the file itself, and a refusal or the launch clear leaves the data directory
/// empty.
struct PreparerTests {
    private let previews = Previews(thumbnailSide: 96, waveformBars: 8)

    @Test func aHEICPhotoFromThePickerBecomesAJPEGWithinTheChatsBounds() async throws {
        let data = try makeDataDirectory()
        let picked = try #require(NSItemProvider(contentsOf: try findFixture("photo.heic")))
        let accepts = Accepts(
            mimeTypes: ["image/jpeg"], maxBytes: 1 << 20, maxWidth: 320, maxHeight: 320, maxDurationMs: 0)
        let preparation = try await Preparer(dataDirectory: data).prepare(
            .item(picked), as: .image, accepting: accepts, previewing: previews)
        let photo = try #require(preparation.prepared)
        #expect(photo.mimeType == "image/jpeg")
        #expect((photo.width, photo.height) == (320, 240))
        #expect(try readImageHeader(photo.file) == ImageHeader(type: UTType.jpeg.identifier, width: 320, height: 240))
        #expect(photo.bytes == Int64(try Data(contentsOf: photo.file).count))
        let thumbnail = try readImageHeader(#require(photo.thumbnail))
        #expect(thumbnail == ImageHeader(type: UTType.jpeg.identifier, width: 96, height: 72))
        #expect(try listFiles(data).count == 2)
    }

    @Test func aMOVVideoBecomesAnH264MP4WithinTheChatsBoundsWithItsFirstFrame() async throws {
        let data = try makeDataDirectory()
        let accepts = Accepts(
            mimeTypes: ["video/mp4"], maxBytes: 1 << 24, maxWidth: 320, maxHeight: 320, maxDurationMs: 60_000)
        let preparation = try await Preparer(dataDirectory: data).prepare(
            .file(try findFixture("video.mov")), as: .video, accepting: accepts, previewing: previews)
        let video = try #require(preparation.prepared)
        #expect(video.mimeType == "video/mp4")
        #expect((video.width, video.height) == (320, 240))
        #expect(abs(video.durationMs - 2000) <= 50)
        let track = try #require(try await AVURLAsset(url: video.file).loadTracks(withMediaType: .video).first)
        let format = try #require(try await track.load(.formatDescriptions).first)
        #expect(CMFormatDescriptionGetMediaSubType(format) == kCMVideoCodecType_H264)
        #expect(try await track.load(.naturalSize) == CGSize(width: 320, height: 240))
        let thumbnail = try readImageHeader(#require(video.thumbnail))
        #expect(thumbnail == ImageHeader(type: UTType.jpeg.identifier, width: 96, height: 72))
    }

    @Test func aTurnedPhotoGoesUprightWithoutItsLocation() async throws {
        let data = try makeDataDirectory()
        let source = try findFixture("photo-turned.heic")
        #expect(try readProperties(source)[kCGImagePropertyGPSDictionary] != nil)
        let accepts = Accepts(
            mimeTypes: ["image/jpeg"], maxBytes: 1 << 20, maxWidth: 320, maxHeight: 320, maxDurationMs: 0)
        let preparation = try await Preparer(dataDirectory: data).prepare(
            .file(source), as: .image, accepting: accepts, previewing: previews)
        let photo = try #require(preparation.prepared)
        #expect((photo.width, photo.height) == (240, 320))
        #expect(try readImageHeader(photo.file) == ImageHeader(type: UTType.jpeg.identifier, width: 240, height: 320))
        let written = try readProperties(photo.file)
        #expect(written[kCGImagePropertyGPSDictionary] == nil)
        #expect((written[kCGImagePropertyOrientation] as? Int ?? 1) == 1)
    }

    @Test func aTurnedVideoGoesUprightWithoutItsLocation() async throws {
        let data = try makeDataDirectory()
        let source = try findFixture("video-turned.mov")
        #expect(try await countLocationItems(AVURLAsset(url: source)) > 0)
        let accepts = Accepts(
            mimeTypes: ["video/mp4"], maxBytes: 1 << 24, maxWidth: 320, maxHeight: 320, maxDurationMs: 60_000)
        let preparation = try await Preparer(dataDirectory: data).prepare(
            .file(source), as: .video, accepting: accepts, previewing: previews)
        let video = try #require(preparation.prepared)
        #expect((video.width, video.height) == (240, 320))
        let exported = AVURLAsset(url: video.file)
        let track = try #require(try await exported.loadTracks(withMediaType: .video).first)
        #expect(try await track.load(.naturalSize) == CGSize(width: 240, height: 320))
        #expect(try await track.load(.preferredTransform) == .identity)
        #expect(try await countLocationItems(exported) == 0)
        let thumbnail = try readImageHeader(#require(video.thumbnail))
        #expect(thumbnail == ImageHeader(type: UTType.jpeg.identifier, width: 72, height: 96))
    }

    @Test func anM4ARecordingGoesAsAVoiceNoteWithItsLengthAndAWaveformThatRisesWithIt() async throws {
        let data = try makeDataDirectory()
        let source = try findFixture("recording.m4a")
        let accepts = Accepts(
            mimeTypes: ["audio/*", "audio/mp4"], maxBytes: 1 << 20, maxWidth: 0, maxHeight: 0, maxDurationMs: 60_000)
        let preparation = try await Preparer(dataDirectory: data).prepare(
            .file(source), as: .voice, accepting: accepts, previewing: previews)
        let voice = try #require(preparation.prepared)
        #expect(voice.mimeType == "audio/mp4")
        #expect(abs(voice.durationMs - 3000) <= 50)
        #expect(try Data(contentsOf: voice.file) == Data(contentsOf: source))
        let bars = [UInt8](voice.waveform)
        #expect(bars.count == previews.waveformBars)
        #expect(bars.max() == 255)
        #expect(try #require(bars.first) < #require(bars.last))
        #expect(voice.thumbnail == nil)
    }

    @Test func anM4ARecordingGoesAsOggOpusWhereTheChatTakesVoiceNotesOnlyAsThat() async throws {
        let data = try makeDataDirectory()
        let source = try findFixture("recording.m4a")
        let accepts = Accepts(
            mimeTypes: ["audio/ogg; codecs=opus"], maxBytes: 1 << 20, maxWidth: 0, maxHeight: 0,
            maxDurationMs: 60_000)
        let preparation = try await Preparer(dataDirectory: data).prepare(
            .file(source), as: .voice, accepting: accepts, previewing: previews)
        let voice = try #require(preparation.prepared)
        #expect(voice.mimeType == "audio/ogg; codecs=opus")
        #expect(abs(voice.durationMs - 3000) <= 50)
        #expect(try voice.bytes == voice.file.resourceValues(forKeys: [.fileSizeKey]).fileSize.map(Int64.init))
        #expect(try listFiles(data).map(\.lastPathComponent) == [voice.file.lastPathComponent])

        let pages = try readOggPages(Data(contentsOf: voice.file))
        try #require(pages.count >= 3)
        #expect(pages.allSatisfy { $0.checksumHolds })
        #expect(pages.map(\.sequence) == (0..<UInt32(pages.count)).map(\.self))
        #expect(Set(pages.map(\.serial)).count == 1)
        let others = Array(repeating: false, count: pages.count - 1)
        #expect(pages.map { $0.flags & OggPage.beginsStream != 0 } == [true] + others)
        #expect(pages.map { $0.flags & OggPage.endsStream != 0 } == others + [true])
        let head = [UInt8](try #require(pages[0].packets.first))
        #expect(pages[0].packets.count == 1)
        #expect(Array(head.prefix(8)) == Array("OpusHead".utf8))
        #expect(head[8] == 1)
        #expect(head[9] == 1)
        #expect(readLittleEndian(head, at: 12, bytes: 4) == 44_100)
        #expect(pages[1].packets.count == 1)
        #expect(try #require(pages[1].packets.first).prefix(8) == Data("OpusTags".utf8))
        #expect(pages[0].granule == 0 && pages[1].granule == 0)
        let preSkip = Int64(readLittleEndian(head, at: 10, bytes: 2))
        let lastGranule = try #require(pages.last).granule
        #expect(abs((lastGranule - preSkip) * 1000 / 48_000 - voice.durationMs) <= 1)

        let bars = [UInt8](voice.waveform)
        #expect(bars.count == previews.waveformBars)
        #expect(bars.max() == 255)
        #expect(voice.thumbnail == nil)
    }

    @Test func aPDFGoesAsItIsUnderANameOfItsOwn() async throws {
        let data = try makeDataDirectory()
        let source = try findFixture("document.pdf")
        let accepts = Accepts(mimeTypes: ["*/*"], maxBytes: 1 << 20, maxWidth: 0, maxHeight: 0, maxDurationMs: 0)
        let preparation = try await Preparer(dataDirectory: data).prepare(
            .file(source), as: .file, accepting: accepts, previewing: previews)
        let document = try #require(preparation.prepared)
        #expect(document.mimeType == "application/pdf")
        #expect(try Data(contentsOf: document.file) == Data(contentsOf: source))
        #expect(document.file.lastPathComponent != source.lastPathComponent)
        #expect((document.width, document.height, document.durationMs) == (0, 0, 0))
        #expect(document.thumbnail == nil)
    }

    @Test(arguments: RefusalCase.all)
    func aPickTheChatCannotTakeIsRefusedLeavingNothing(_ refusal: RefusalCase) async throws {
        let data = try makeDataDirectory()
        let preparation = try await Preparer(dataDirectory: data).prepare(
            .file(try findFixture(refusal.fixture)), as: refusal.kind, accepting: refusal.accepts, previewing: previews)
        #expect(preparation == .refused(refusal.refusal))
        #expect(try listFiles(data).isEmpty)
    }

    @Test func deletingAPreparedPhotoRemovesItAndItsThumbnail() async throws {
        let data = try makeDataDirectory()
        let preparer = Preparer(dataDirectory: data)
        let accepts = Accepts(
            mimeTypes: ["image/jpeg"], maxBytes: 1 << 20, maxWidth: 320, maxHeight: 320, maxDurationMs: 0)
        let preparation = try await preparer.prepare(
            .file(try findFixture("photo.heic")), as: .image, accepting: accepts, previewing: previews)
        preparer.discard(try #require(preparation.prepared))
        #expect(try listFiles(data).isEmpty)
    }

    @Test func theLaunchClearLeavesTheDataDirectoryEmpty() async throws {
        let data = try makeDataDirectory()
        let preparer = Preparer(dataDirectory: data)
        let photos = Accepts(
            mimeTypes: ["image/jpeg"], maxBytes: 1 << 20, maxWidth: 320, maxHeight: 320, maxDurationMs: 0)
        let files = Accepts(mimeTypes: ["*/*"], maxBytes: 1 << 20, maxWidth: 0, maxHeight: 0, maxDurationMs: 0)
        _ = try await preparer.prepare(
            .file(try findFixture("photo.heic")), as: .image, accepting: photos, previewing: previews)
        _ = try await preparer.prepare(
            .file(try findFixture("document.pdf")), as: .file, accepting: files, previewing: previews)
        #expect(try listFiles(data).count == 3)
        try preparer.clear()
        #expect(try listFiles(data).isEmpty)
        try preparer.clear()
    }
}

/// A fixture picked for a chat that does not take it, and why.
struct RefusalCase: Sendable, CustomTestStringConvertible {
    var testDescription: String
    var fixture: String
    var kind: AttachmentKind
    var accepts: Accepts
    var refusal: Refusal

    static let all: [RefusalCase] = [
        RefusalCase(
            testDescription: "a photo where the chat takes no JPEG", fixture: "photo.heic", kind: .image,
            accepts: Accepts(
                mimeTypes: ["image/png"], maxBytes: 1 << 20, maxWidth: 320, maxHeight: 320, maxDurationMs: 0),
            refusal: .notConvertible),
        RefusalCase(
            testDescription: "a photo larger than the chat takes", fixture: "photo.heic", kind: .image,
            accepts: Accepts(mimeTypes: ["image/*"], maxBytes: 100, maxWidth: 320, maxHeight: 320, maxDurationMs: 0),
            refusal: .tooLarge),
        RefusalCase(
            testDescription: "a video longer than the chat takes", fixture: "video.mov", kind: .video,
            accepts: Accepts(
                mimeTypes: ["video/mp4"], maxBytes: 1 << 24, maxWidth: 320, maxHeight: 320, maxDurationMs: 1000),
            refusal: .tooLong),
        RefusalCase(
            testDescription: "a video where the chat takes no MP4", fixture: "video.mov", kind: .video,
            accepts: Accepts(
                mimeTypes: ["video/quicktime"], maxBytes: 1 << 24, maxWidth: 320, maxHeight: 320,
                maxDurationMs: 60_000),
            refusal: .notConvertible),
        RefusalCase(
            testDescription: "a video larger than the chat takes", fixture: "video.mov", kind: .video,
            accepts: Accepts(
                mimeTypes: ["video/*"], maxBytes: 1000, maxWidth: 320, maxHeight: 320, maxDurationMs: 60_000),
            refusal: .tooLarge),
        RefusalCase(
            testDescription: "a picked audio file where the chat takes only Ogg Opus", fixture: "recording.m4a",
            kind: .audio,
            accepts: Accepts(
                mimeTypes: ["audio/ogg; codecs=opus"], maxBytes: 1 << 20, maxWidth: 0, maxHeight: 0,
                maxDurationMs: 60_000),
            refusal: .notConvertible),
        RefusalCase(
            testDescription: "a recording larger as Ogg Opus than the chat takes", fixture: "recording.m4a",
            kind: .voice,
            accepts: Accepts(
                mimeTypes: ["audio/ogg; codecs=opus"], maxBytes: 100, maxWidth: 0, maxHeight: 0,
                maxDurationMs: 60_000),
            refusal: .tooLarge),
        RefusalCase(
            testDescription: "a recording longer than the chat takes", fixture: "recording.m4a", kind: .voice,
            accepts: Accepts(
                mimeTypes: ["audio/mp4"], maxBytes: 1 << 20, maxWidth: 0, maxHeight: 0, maxDurationMs: 1000),
            refusal: .tooLong),
        RefusalCase(
            testDescription: "a recording larger than the chat takes", fixture: "recording.m4a", kind: .voice,
            accepts: Accepts(mimeTypes: ["audio/*"], maxBytes: 100, maxWidth: 0, maxHeight: 0, maxDurationMs: 60_000),
            refusal: .tooLarge),
        RefusalCase(
            testDescription: "a document of a type the chat does not take", fixture: "document.pdf", kind: .file,
            accepts: Accepts(mimeTypes: ["image/*"], maxBytes: 1 << 20, maxWidth: 0, maxHeight: 0, maxDurationMs: 0),
            refusal: .notConvertible),
        RefusalCase(
            testDescription: "a document larger than the chat takes", fixture: "document.pdf", kind: .file,
            accepts: Accepts(
                mimeTypes: ["application/pdf"], maxBytes: 100, maxWidth: 0, maxHeight: 0, maxDurationMs: 0),
            refusal: .tooLarge),
    ]
}

/// An image file's type and size, read from its header.
private struct ImageHeader: Equatable {
    var type: String
    var width: Int
    var height: Int
}

private func readProperties(_ file: URL) throws -> [CFString: Any] {
    let image = try #require(CGImageSourceCreateWithURL(file as CFURL, nil))
    return try #require(CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any])
}

private func countLocationItems(_ asset: AVAsset) async throws -> Int {
    let items = try await asset.load(.metadata)
    return items.filter { $0.identifier?.rawValue.localizedCaseInsensitiveContains("location") ?? false }.count
}

private func readImageHeader(_ file: URL) throws -> ImageHeader {
    let image = try #require(CGImageSourceCreateWithURL(file as CFURL, nil))
    let properties = try #require(CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any])
    return ImageHeader(
        type: try #require(CGImageSourceGetType(image)) as String,
        width: try #require(properties[kCGImagePropertyPixelWidth] as? Int),
        height: try #require(properties[kCGImagePropertyPixelHeight] as? Int))
}

private func findFixture(_ name: String) throws -> URL {
    let file = URL(filePath: name)
    return try #require(
        Bundle.module.url(
            forResource: file.deletingPathExtension().lastPathComponent, withExtension: file.pathExtension,
            subdirectory: "Fixtures"))
}

/// A fresh data directory for one test, as the app's would be.
private func makeDataDirectory() throws -> URL {
    let data = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
    return data
}

/// Every file under the data directory, at any depth.
private func listFiles(_ data: URL) throws -> [URL] {
    let walk = try #require(FileManager.default.enumerator(at: data, includingPropertiesForKeys: [.isRegularFileKey]))
    return try walk.compactMap { $0 as? URL }.filter {
        try $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true
    }
}

extension Preparation {
    fileprivate var prepared: PreparedFile? {
        if case .prepared(let file) = self { file } else { nil }
    }
}
