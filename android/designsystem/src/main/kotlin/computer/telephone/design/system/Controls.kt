package computer.telephone.design.system

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.FloatingActionButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.ToggleButtonDefaults
import androidx.compose.material3.ToggleButtonShapes
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics

// Material's controls where its choice is not the design's, each the system's own component with the token set: the
// floating action, the search field and the segments.

// FloatingAction is a screen's floating action button, such as the chat list's new chat: on the accent with its ink,
// and flat, as nothing on the page casts a shadow (R-9, C150).
@Composable
fun FloatingAction(
    symbol: ImageVector,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val flat = Tokens.Space.x0
    FloatingActionButton(
        onClick = onClick,
        modifier = modifier,
        containerColor = colors.accentFill,
        contentColor = colors.textOnAccent,
        elevation = FloatingActionButtonDefaults.elevation(flat, flat, flat, flat),
    ) {
        Icon(symbol, contentDescription = label)
    }
}

// SearchField is a screen's search field, such as the chat list's: a capsule on the page's inset fill, not the search
// bar's raised container, with the search symbol and one line.
@Composable
fun SearchField(
    state: TextFieldState,
    modifier: Modifier = Modifier,
    placeholder: String = stringResource(R.string.ds_search),
) {
    TextField(
        state = state,
        modifier = modifier.fillMaxWidth().heightIn(min = Tokens.Size.hit),
        textStyle = Tokens.Typography.body,
        placeholder = { Text(placeholder, style = Tokens.Typography.body) },
        leadingIcon = { Icon(Symbols.search, contentDescription = null) },
        lineLimits = TextFieldLineLimits.SingleLine,
        shape = CircleShape,
        colors = quietFieldColors(TelephoneTheme.colors.surfaceScreenInset),
    )
}

// Segments chooses one of a few options, as Material 3 Expressive's connected button group: the chosen one on the
// accent and round, the others on the page's quiet fill, two dp apart with inner corners tight.
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun Segments(
    options: List<String>,
    selected: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.segmentGap)) {
        options.forEachIndexed { index, option ->
            val shape = makeSegmentShape(first = index == 0, last = index == options.lastIndex)
            ToggleButton(
                checked = index == selected,
                onCheckedChange = { onSelect(index) },
                modifier = Modifier.weight(1f).semantics { role = Role.RadioButton },
                shapes = ToggleButtonShapes(shape = shape, pressedShape = shape, checkedShape = CircleShape),
                colors =
                    ToggleButtonDefaults.toggleButtonColors(
                        containerColor = colors.surfaceScreenInset,
                        contentColor = colors.textPrimary,
                        checkedContainerColor = colors.accentFill,
                        checkedContentColor = colors.textOnAccent,
                    ),
            ) {
                Text(option, style = Tokens.Typography.smallButton, maxLines = 1)
            }
        }
    }
}

// A segment's corners: round at the group's ends, tight between segments.
private fun makeSegmentShape(
    first: Boolean,
    last: Boolean,
): RoundedCornerShape {
    val outer = Tokens.Radius.segmentOuter
    val inner = Tokens.Radius.segmentInner
    return RoundedCornerShape(
        topStart = if (first) outer else inner,
        bottomStart = if (first) outer else inner,
        topEnd = if (last) outer else inner,
        bottomEnd = if (last) outer else inner,
    )
}

@BoardPreviews
@Composable
private fun ControlsPreview() {
    val margin = Modifier.padding(horizontal = Tokens.Layout.screenMarginList)
    Board(Page.Screen) {
        Sample("The search field, empty and searching") {
            Column(margin, verticalArrangement = Arrangement.spacedBy(Tokens.Layout.item)) {
                SearchField(rememberTextFieldState())
                SearchField(rememberTextFieldState("Aisyah"))
            }
        }
        Sample("Segments, the first chosen") {
            Segments(listOf("Chats", "Members", "Memories"), selected = 0, onSelect = {}, modifier = margin)
        }
        Sample("The floating action: a new chat") {
            Row(margin.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                FloatingAction(Symbols.addComment, "New chat", onClick = {})
            }
        }
    }
}
