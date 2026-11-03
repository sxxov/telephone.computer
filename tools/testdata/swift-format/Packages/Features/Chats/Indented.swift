// Two spaces where ios/.swift-format asks for four, at the mark. The line after it is longer than swift format's
// default of 100 columns, and within the 120 that .swift-format allows.
struct Indented {
  let name = "chats"  // want "Indentation"
    let summary = "Longer than swift format's default of one hundred columns, within this repository's"
}
