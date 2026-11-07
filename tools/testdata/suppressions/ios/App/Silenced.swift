// Each way to silence our own rules that SwiftLint 0.65 obeys, each marked: by the rule's name, every custom rule,
// or all, for a line or a file.
func silenced(_ token: String) {
    // swiftlint:disable:next print_or_log // want "a SwiftLint command"
    print(token)
    // swiftlint:disable:next crash_message // want "a SwiftLint command"
    fatalError("\(token)")
    // swiftlint:disable:next custom_rules // want "a SwiftLint command"
    print(token)
    print(token) // swiftlint:disable:this print_or_log // want "a SwiftLint command"
}

// swiftlint:disable print_or_log crash_message // want "a SwiftLint command"

// swiftlint :disable print_or_log is no command: SwiftLint reads one only with nothing between its name and the colon.
