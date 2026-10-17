import ConnectorRuntime
import Foundation
import WebKit

// The cookie jar of the Instagram and Messenger sign-in window (NU-13, C132),
// for the Go runtime. The window is react-native-webview's WKWebView, which
// keeps its cookies in the default website data store; only native code can
// read that store, and only here are the HttpOnly session cookies visible.
// The cookies go straight to Go (setCookieSource): they never pass through
// JavaScript, a log or a file. The app's only web view is this window, so
// clearing the store clears the window and nothing else.
final class MetaLoginCookies: NSObject, MobileCookieSourceProtocol {
  static let shared = MetaLoginCookies()

  /// How long a call waits for the main thread and the store.
  private static let timeout: TimeInterval = 10

  /// What a call ends with, kept apart from the closure that runs on the main thread.
  private final class Outcome: @unchecked Sendable {
    private let lock = NSLock()
    private var found: [String: (domain: String, value: String)] = [:]
    func keep(_ cookie: HTTPCookie) {
      lock.lock()
      defer { lock.unlock() }
      // Of two cookies of one name the one on the longer (more specific) domain is the one sent.
      if let known = found[cookie.name], known.domain.count >= cookie.domain.count { return }
      found[cookie.name] = (cookie.domain, cookie.value)
    }
    func values() -> [String: String] {
      lock.lock()
      defer { lock.unlock() }
      return found.mapValues { $0.value }
    }
  }

  private static func failure(_ message: String) -> NSError {
    NSError(domain: "ConnectorRuntime", code: 9, userInfo: [NSLocalizedDescriptionKey: message])
  }

  /// Whether the browser would send this cookie to the page.
  private static func applies(_ cookie: HTTPCookie, to url: URL) -> Bool {
    guard let host = url.host?.lowercased() else { return false }
    let domain = cookie.domain.lowercased()
    let bare = domain.hasPrefix(".") ? String(domain.dropFirst()) : domain
    let hostMatches = host == bare || (domain.hasPrefix(".") && host.hasSuffix("." + bare))
    let path = url.path.isEmpty ? "/" : url.path
    return hostMatches && path.hasPrefix(cookie.path) && (!cookie.isSecure || url.scheme == "https")
  }

  /// Runs `work` on the main thread, where WebKit's stores are used, and waits for it to call back.
  /// False when it did not finish in time, or when this is the main thread (waiting would never end).
  private func onMainThread(_ work: @escaping (@escaping () -> Void) -> Void) -> Bool {
    if Thread.isMainThread { return false }
    let finished = DispatchSemaphore(value: 0)
    DispatchQueue.main.async { work { finished.signal() } }
    return finished.wait(timeout: .now() + MetaLoginCookies.timeout) == .success
  }

  func readCookies(_ pageURL: String?, names: String?, error: NSErrorPointer) -> String {
    guard let pageURL, let url = URL(string: pageURL), url.scheme == "https", let names else {
      error?.pointee = MetaLoginCookies.failure("The sign-in page is not an https address")
      return ""
    }
    let wanted = Set(names.split(separator: ",").map(String.init))
    let outcome = Outcome()
    let answered = onMainThread { done in
      WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
        for cookie in cookies where wanted.contains(cookie.name) && MetaLoginCookies.applies(cookie, to: url) {
          outcome.keep(cookie)
        }
        done()
      }
    }
    guard answered, let data = try? JSONSerialization.data(withJSONObject: outcome.values()) else {
      error?.pointee = MetaLoginCookies.failure("The sign-in window's cookies could not be read")
      return ""
    }
    return String(decoding: data, as: UTF8.self)
  }

  func clearCookies() throws {
    let cleared = onMainThread { done in
      let store = WKWebsiteDataStore.default()
      store.removeData(
        ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: Date(timeIntervalSince1970: 0)
      ) { done() }
    }
    if !cleared { throw MetaLoginCookies.failure("The sign-in window could not be emptied") }
  }
}
