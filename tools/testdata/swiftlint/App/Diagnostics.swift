import MetricKit

// MetricKit alone brings os's loggers into scope, and logs through a signpost of its own: each is found by name.
func signal(_ token: String) {
    let handle = MXMetricManager.makeLogHandle(category: "session")
    mxSignpost(.event, log: handle, name: "session", "%{public}@", [token]) // want "prints and logs nothing"
    let logger = Logger(subsystem: "computer.telephone", category: "session") // want "prints and logs nothing"
    logger.error("\(token, privacy: .public)")
    os_log("%{public}@", log: handle, type: .error, token) // want "prints and logs nothing"
}
