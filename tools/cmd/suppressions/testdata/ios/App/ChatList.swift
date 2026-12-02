// Every form of SwiftLint command that SwiftLint 0.65 obeys, each marked; tools/cmd/suppressions reads this tree as the
// repository's root. A want mark names the finding its line must have.
let anything: Any = 1

// swiftlint:disable force_cast // want "a SwiftLint command \(swiftlint:\) switches rules off"
let a = anything as! Int
// swiftlint:enable force_cast // want "a SwiftLint command"

// swiftlint: disable force_cast // want "a SwiftLint command"
let b = anything as! Int
// swiftlint: enable force_cast // want "a SwiftLint command"

let c = anything as! Int // swiftlint:disable:this force_cast // want "a SwiftLint command"

//swiftlint:disable:next force_cast // want "a SwiftLint command"
let d = anything as! Int

// The cast is checked. swiftlint:disable:previous force_cast // want "a SwiftLint command"

/* swiftlint:disable all */ // want "a SwiftLint command"

// SwiftLint:disable is no command: SwiftLint finds its marker in lower case only.
let e = anything as? Int
