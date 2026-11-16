import func os.os_log // want "prints and logs nothing" // want "prints and logs nothing"

// One of os's symbols imported is os imported: line 1 is two findings, the import and the name, a mark for each. It
// has a file of its own, since SwiftLint takes it beside import os for a duplicate. The call names it too.
func signal(_ token: String) {
    os_log("%{public}@", token) // want "prints and logs nothing"
}
