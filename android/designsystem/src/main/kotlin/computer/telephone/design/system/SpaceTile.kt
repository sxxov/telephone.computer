package computer.telephone.design.system

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color

// SpaceTile is a Space's icon: its initial on the Space's own colour (C135), fill and ink, or on the monogram grey
// until it has one, at an avatar's size. It is decoration: the name beside it says which Space.
@Composable
fun SpaceTile(
    initial: String,
    size: AvatarSize,
    modifier: Modifier = Modifier,
    fill: Color = TelephoneTheme.colors.contentAvatarFill,
    ink: Color = TelephoneTheme.colors.contentAvatarInitials,
) {
    Row(modifier) {
        Monogram(text = initial, symbol = Symbols.stacks, size = size.dp, ink = ink, fill = fill)
    }
}

@BoardPreviews
@Composable
private fun SpaceTilePreview() {
    val colors = TelephoneTheme.colors
    val tiles =
        listOf(
            Triple("F", colors.contentSpaceBlueFill, colors.contentSpaceBlueInk),
            Triple("O", colors.contentSpaceOrangeFill, colors.contentSpaceOrangeInk),
            Triple("G", colors.contentSpaceGreenFill, colors.contentSpaceGreenInk),
            Triple("S", colors.contentSpacePurpleFill, colors.contentSpacePurpleInk),
            Triple("P", colors.contentSpacePinkFill, colors.contentSpacePinkInk),
            Triple("T", colors.contentSpaceTealFill, colors.contentSpaceTealInk),
        )
    Board(Page.Screen) {
        Sample("Each colour, at the list size") {
            Row(
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
                horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
            ) {
                tiles.forEach { (initial, fill, ink) -> SpaceTile(initial, AvatarSize.List, fill = fill, ink = ink) }
            }
        }
        Sample("No colour yet, and the header size") {
            Row(
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
                horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SpaceTile("B", AvatarSize.List)
                SpaceTile(
                    "F",
                    AvatarSize.Header,
                    fill = colors.contentSpaceGreenFill,
                    ink = colors.contentSpaceGreenInk,
                )
            }
        }
    }
}
