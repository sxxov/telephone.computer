// swift-format-ignore-file // want "a swift format command \(swift-format-ignore\) switches its rules off"

// Every form of swift format's ignore directive that swift format obeys, each marked.

// swift-format-ignore // want "a swift format command"
struct Composer {
  var height = 0
}

//swift-format-ignore: NeverForceUnwrap // want "a swift format command"
let text: String? = ""

/* swift-format-ignore */ // want "a swift format command"
struct Draft {
  var body = ""
}

// SWIFT-FORMAT-IGNORE is no directive: swift format finds it in lower case only.
struct Sent {}
