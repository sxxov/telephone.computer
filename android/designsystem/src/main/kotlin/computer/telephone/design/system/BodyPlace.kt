package computer.telephone.design.system

// Where a message's body (MessageBody) sits. In a bubble it is as wide as its widest line. In a suggestion group and
// the reply sheet it fills its container's width, so its meta takes the container's end as a bubble's does. In the
// reply sheet its words take at most Count.sheetMessageLines lines: past them the last ends in an ellipsis and the
// meta takes a line of its own under them, while TalkBack reads the words whole. In a bubble and a group the body is
// its own node for a screen reader; in the reply sheet it is its header's, which reads it with the grabber as one
// target (ownNode false).
internal enum class BodyPlace(
    val fills: Boolean,
    val lines: Int,
    val ownNode: Boolean,
) {
    Bubble(fills = false, lines = Int.MAX_VALUE, ownNode = true),
    Group(fills = true, lines = Int.MAX_VALUE, ownNode = true),
    Sheet(fills = true, lines = Tokens.Count.sheetMessageLines, ownNode = false),
}
