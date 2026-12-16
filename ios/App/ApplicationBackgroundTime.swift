import Platform
import UIKit

/// ApplicationBackgroundTime is the app's BackgroundTime: UIApplication's background tasks, which an app extension
/// cannot reach, so the app hands them to the lifecycle adaptor.
struct ApplicationBackgroundTime: BackgroundTime {
    var timeRemaining: TimeInterval { UIApplication.shared.backgroundTimeRemaining }

    func beginTask(expiring expire: @escaping @MainActor @Sendable () -> Void) -> UIBackgroundTaskIdentifier {
        UIApplication.shared.beginBackgroundTask(expirationHandler: expire)
    }

    func endTask(_ task: UIBackgroundTaskIdentifier) {
        UIApplication.shared.endBackgroundTask(task)
    }
}
