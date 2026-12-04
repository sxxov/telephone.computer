import SwiftUI

extension Text {
    /// The notice a message deleted for everyone shows in place of its words, the person's own named as theirs.
    static func makeDeletedNotice(fromMe: Bool) -> Text {
        fromMe ? Text("You deleted this message") : Text("This message was deleted")
    }

    /// The notice after its glyph, in italics, as the bubble, the preview and a quote write it.
    static func makeDeletedLine(fromMe: Bool) -> Text {
        Text("\(Image(systemName: "nosign")) \(makeDeletedNotice(fromMe: fromMe))").italic()
    }
}
