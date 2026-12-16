package computer.telephone.design.system

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.painter.BrushPainter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp

// Avatar is a person's or a chat's picture in a circle, or, with no picture, their initials on the one monogram grey
// everyone shares (C135), or a person symbol where the core gives none (a name with no letters, a phone number). It
// keeps its size at every text size, as the system's avatars do, and is decoration: the name beside it says who it is.
@Composable
fun Avatar(
    initials: String,
    size: AvatarSize,
    modifier: Modifier = Modifier,
    picture: Painter? = null,
) {
    val colors = TelephoneTheme.colors
    Box(modifier.clip(CircleShape)) {
        Monogram(
            text = initials,
            symbol = Symbols.person,
            size = size.dp,
            ink = colors.contentAvatarInitials,
            fill = colors.contentAvatarFill,
        )
        picture?.let {
            Image(
                it,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.matchParentSize(),
            )
        }
    }
}

// Where an avatar is, which decides its size.
enum class AvatarSize(
    internal val dp: Dp,
) {
    // Leading a chat list row.
    ChatList(Tokens.Size.avatarChatRow),

    // Leading a plain list row: a contact, a member.
    List(Tokens.Size.avatarList),

    // In a bar: the person's own beside the Chats title, and a chat's beside its name in the conversation.
    Bar(Tokens.Size.avatarBar),

    // Heading a profile.
    Header(Tokens.Size.avatarHeader),
}

// A monogram: its initials, or a symbol when it has none, at a share of the avatar (Share.monogram), since the avatar
// does not grow with the text.
@Composable
internal fun Monogram(
    text: String,
    symbol: ImageVector,
    size: Dp,
    ink: Color,
    fill: Color,
) {
    Box(
        Modifier
            .size(size)
            .background(fill, CircleShape)
            .clearAndSetSemantics {},
        contentAlignment = Alignment.Center,
    ) {
        if (text.isEmpty()) {
            Icon(
                symbol,
                contentDescription = null,
                tint = ink,
                modifier = Modifier.size(size * Tokens.Share.monogramSymbol),
            )
        } else {
            val points = with(LocalDensity.current) { (size * Tokens.Share.monogramInitials).toSp() }
            Text(text, style = TextStyle(fontSize = points, fontWeight = FontWeight.SemiBold), color = ink)
        }
    }
}

@BoardPreviews
@Composable
private fun AvatarPreview() {
    Board(Page.Screen) {
        Sample("Initials, at each size: chat list, list, bar, header") {
            Row(
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
                horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Avatar("AR", AvatarSize.ChatList)
                Avatar("WJ", AvatarSize.List)
                Avatar("D", AvatarSize.Bar)
                Avatar("NI", AvatarSize.Header)
            }
        }
        Sample("No initials: a name with no letters, such as a phone number") {
            Avatar(
                "",
                AvatarSize.ChatList,
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
            )
        }
        Sample("A picture") {
            val colors = TelephoneTheme.colors
            val photo =
                BrushPainter(
                    Brush.linearGradient(
                        listOf(
                            colors.contentSpaceOrangeFill,
                            colors.contentSpacePinkFill,
                            colors.contentSpacePurpleFill,
                        ),
                    ),
                )
            Avatar(
                "F",
                AvatarSize.ChatList,
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
                picture = photo,
            )
        }
    }
}
