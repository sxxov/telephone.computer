package computer.telephone.designsystem

// Where a message's body (MessageBody) sits. In a bubble it is as wide as its widest line. In a suggestion group and
// the reply sheet it fills its container's width, so its meta takes the container's end as a bubble's does. In the
// reply sheet its words take at most Count.sheetMessageLines lines: past them the last ends in an ellipsis and the
// meta takes a line of its own under them, while TalkBack reads the words whole.
internal enum class BodyPlace(
    val fills: Boolean,
    val lines: Int,
) {
    Bubble(fills = false, lines = Int.MAX_VALUE),
    Group(fills = true, lines = Int.MAX_VALUE),
    Sheet(fills = true, lines = Tokens.Count.sheetMessageLines),
}
