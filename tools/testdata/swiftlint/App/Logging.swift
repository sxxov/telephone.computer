import Foundation
import os

// Printing and logging outside the feature modules, at each mark: the ban holds in the app and every package. A
// comment may still say print(token) or NSLog("%@", token), and a string may hold "os_log(".
struct Session {
    let token: String

    func leak(_ logger: Logger, _ printer: Printer) {
        print(token) // want "prints and logs nothing"
        print("signed in", token, separator: " ") // want "prints and logs nothing"
        Swift.print(token) // want "prints and logs nothing"
        debugPrint(self) // want "prints and logs nothing"
        dump(self) // want "prints and logs nothing"
        Swift.dump(self) // want "prints and logs nothing"
        NSLog("%@", token) // want "prints and logs nothing"
        os_log("%{public}@", token) // want "prints and logs nothing"
        let log = Logger(subsystem: "computer.telephone", category: "session") // want "prints and logs nothing"
        let qualified = os.Logger() // want "prints and logs nothing"
        log.info("\(token)")
        qualified.info("\(token)")

        // Allowed: a stream of one's own, a method of that name on a value or declared, and the word in a string.
        var dumped = ""
        dump(self, to: &dumped)
        printer.print(dumped)
        _ = "print(token) and os_log("
    }
}

// Printer is any value with a method named print.
struct Printer {
    func print(_: String) {}
}
