import Foundation
import QuickLook
import UIKit

// Platform calls that hand an attachment's copy to Quick Look and remove the
// copies (NU-08, contracts/native/attachment.ts). The app copies a file out of
// its protected attachment cache into one folder of its cache directory, under
// a name with the right extension, and asks for that copy to be shown: Quick
// Look decides what it is by the extension. Nothing here reads the file, logs
// its name or sends it anywhere, and a file outside the copies folder is
// refused.
enum AttachmentFilesPlatform {
  /// The folder of the cache directory the copies live in (ATTACHMENT_COPIES_FOLDER).
  private static let copiesFolder = "attachment-copies"

  private struct OpenRequest: Decodable {
    let uri: String
    let name: String
  }

  /// Answers one of the attachment calls with its encoded response.
  static func call(_ method: String, _ request: String) async throws -> String {
    switch method {
    case "openFile":
      let opening = try JSONDecoder().decode(OpenRequest.self, from: Data(request.utf8))
      guard let copy = copy(at: opening.uri) else {
        throw NSError(
          domain: "ConnectorRuntime", code: 9,
          userInfo: [NSLocalizedDescriptionKey: "The file is not a copy in the app's cache"])
      }
      let shown = await QuickLookPresenter.present(copy, title: opening.name)
      return try encode(["outcome": shown ? "shown" : "unsupported"])
    case "clearAttachmentCopies":
      return try encode(["cleared": clearCopies()])
    default:
      throw NSError(
        domain: "ConnectorRuntime", code: 8,
        userInfo: [NSLocalizedDescriptionKey: "Unsupported platform call"])
    }
  }

  /// The folder of copies, inside the cache directory the system may empty.
  private static func copiesDirectory() -> URL? {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
      .appendingPathComponent(copiesFolder, isDirectory: true)
  }

  /// The file a `file:///` URI names, when it is inside the copies folder; nil for any other.
  private static func copy(at uri: String) -> URL? {
    guard let url = URL(string: uri), url.isFileURL, let directory = copiesDirectory() else {
      return nil
    }
    // Resolved on both sides, so ".." and symbolic links cannot step out of the folder.
    let file = url.resolvingSymlinksInPath().path
    let folder = directory.resolvingSymlinksInPath().path
    return file.hasPrefix(folder + "/") ? url : nil
  }

  /// Removes the folder of copies; true when it is gone (a folder that was never made is gone).
  @discardableResult
  static func clearCopies() -> Bool {
    guard let directory = copiesDirectory() else { return false }
    guard FileManager.default.fileExists(atPath: directory.path) else { return true }
    do {
      try FileManager.default.removeItem(at: directory)
      return true
    } catch {
      return false
    }
  }

  private static func encode(_ response: [String: Any]) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: response), as: UTF8.self)
  }
}

/// Presents the system's Quick Look over whatever is on screen, and holds what it
/// needs until the person closes it.
private final class QuickLookPresenter: NSObject, QLPreviewControllerDataSource,
  QLPreviewControllerDelegate
{
  /// The presenter of the preview on screen: Quick Look keeps its data source weakly.
  @MainActor private static var current: QuickLookPresenter?

  /// The file, and the title Quick Look shows for it.
  private final class Item: NSObject, QLPreviewItem {
    let previewItemURL: URL?
    let previewItemTitle: String?

    init(url: URL, title: String) {
      previewItemURL = url
      previewItemTitle = title
    }
  }

  private let item: Item

  private init(item: Item) {
    self.item = item
  }

  /// Shows the file in Quick Look; false when Quick Look cannot preview this kind of file.
  @MainActor
  static func present(_ url: URL, title: String) -> Bool {
    let item = Item(url: url, title: title)
    guard QLPreviewController.canPreview(item), let top = topViewController() else {
      return false
    }
    let presenter = QuickLookPresenter(item: item)
    let controller = QLPreviewController()
    controller.dataSource = presenter
    controller.delegate = presenter
    current = presenter
    top.present(controller, animated: true)
    return true
  }

  @MainActor
  private static func topViewController() -> UIViewController? {
    let scene = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
    var top = scene?.windows.first { $0.isKeyWindow }?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }

  func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
    1
  }

  func previewController(_ controller: QLPreviewController, previewItemAt index: Int)
    -> QLPreviewItem
  {
    item
  }

  nonisolated func previewControllerDidDismiss(_ controller: QLPreviewController) {
    Task { @MainActor in QuickLookPresenter.current = nil }
  }
}
