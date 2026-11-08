package computer.telephone.designsystem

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
// everyone shares (C135). It keeps its size at every text size, as the system's avatars do, and is decoration: the
// name beside it says who it is. name gives the initials when there is no picture.
@Composable
fun Avatar(
    name: String,
    size: AvatarSize,
    modifier: Modifier = Modifier,
    picture: Painter? = null,
) {
    val colors = TelephoneTheme.colors
    Box(modifier.clip(CircleShape)) {
        Monogram(
            text = initials(name),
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

    // In a bar: the person's own, beside the Chats title.
    Bar(Tokens.Size.avatarBar),

    // Heading a profile.
    Header(Tokens.Size.avatarHeader),
}

// A monogram: its initials, or a symbol when the name has no letters (a phone number), at a fixed share of the
// avatar, since the avatar does not grow with the text.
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
            Icon(symbol, contentDescription = null, tint = ink, modifier = Modifier.size(size * SYMBOL_SHARE))
        } else {
            val points = with(LocalDensity.current) { (size * INITIALS_SHARE).toSp() }
            Text(text, style = TextStyle(fontSize = points, fontWeight = FontWeight.SemiBold), color = ink)
        }
    }
}

// The initials' size and the symbol's, as shares of the avatar's.
private const val INITIALS_SHARE = 0.4f
private const val SYMBOL_SHARE = 0.45f

// The initials a name gives: the first letter of its first two words that start with one, upper-cased.
internal fun initials(name: String): String =
    name
        .split(' ')
        .mapNotNull { word -> word.firstOrNull { it.isLetter() } }
        .take(2)
        .joinToString("")
        .uppercase()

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
                Avatar("Aisyah Rahman", AvatarSize.ChatList)
                Avatar("Wei Jie", AvatarSize.List)
                Avatar("Daniel", AvatarSize.Bar)
                Avatar("Nur Iman", AvatarSize.Header)
            }
        }
        Sample("No letters in the name: a phone number") {
            Avatar(
                "+60 12-345 6789",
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
                "Family",
                AvatarSize.ChatList,
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
                picture = photo,
            )
        }
    }
}
