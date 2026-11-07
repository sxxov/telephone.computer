import Foundation
import OSLog // want "prints and logs nothing"
import os // want "prints and logs nothing"

// Printing and logging outside the feature modules, at each mark: the ban holds in the app and every package. A
// comment may still say print(token) or NSLog("%@", token), and a string may hold "os_log(".
struct Session {
    let token: String

    func leak(_ printer: Printer, _ tokens: [String]) {
        print(token) // want "prints and logs nothing"
        print("signed in", token, separator: " ") // want "prints and logs nothing"
        Swift.print(token) // want "prints and logs nothing"
        `print`(token) // want "prints and logs nothing"
        debugPrint(self) // want "prints and logs nothing"
        dump(self) // want "prints and logs nothing"
        Swift.dump(self) // want "prints and logs nothing"
        dump(["to:": token]) // want "prints and logs nothing"
        dump(tokens.map { $0 + "to:" }, name: "to:") // want "prints and logs nothing"
        NSLog("%@", token) // want "prints and logs nothing"
        Foundation.NSLog("%@", token) // want "prints and logs nothing"
        withVaList([token]) { NSLogv("%@", $0) } // want "prints and logs nothing"
        tokens.forEach(print) // want "prints and logs nothing"
        tokens.forEach(debugPrint) // want "prints and logs nothing"
        tokens.forEach(Swift.dump) // want "prints and logs nothing"
        let printing = Swift.print // want "prints and logs nothing"
        printing(token)

        // Found by name, beside the imports: os and OSLog are not the only imports that bring these into scope
        // (Waveform.swift, Diagnostics.swift). A logger's own calls name none of them.
        let log = Logger(subsystem: "computer.telephone", category: "session") // want "prints and logs nothing"
        let made: Logger = .init() // want "prints and logs nothing"
        let named = Logger.init() // want "prints and logs nothing"
        log.info("\(token)")
        made.info("\(token)")
        named.info("\(token)")
        os_log("%{public}@", token) // want "prints and logs nothing"
        os.os_log("%{public}@", token) // want "prints and logs nothing"
        os_signpost(.event, log: .default, name: "session") // want "prints and logs nothing"
        OSSignposter().emitEvent("session") // want "prints and logs nothing"

        // Allowed: a stream of one's own, a method of that name on a value or declared, an argument label, and the
        // word in a string.
        var dumped = ""
        dump(self, to: &dumped)
        printer.print(dumped)
        printer.`print`(dumped)
        printer.configure(print: true)
        _ = "print(token) and os_log("
    }
}

// A name for os's logger is found by the name it renames.
typealias SessionLog = Logger // want "prints and logs nothing"

// Printer is any value with a method named print.
struct Printer {
    func print(_: String) {}

    func configure(print: Bool) {}
}
