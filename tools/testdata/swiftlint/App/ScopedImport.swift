import func os.os_log // want "prints and logs nothing"

// One of os's symbols imported is os imported, found at its import: os_log is in scope. It has a file of its own, since
// SwiftLint takes it beside import os for a duplicate.
func signal(_ token: String) {
    os_log("%{public}@", token)
}
