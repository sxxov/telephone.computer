package computer.telephone.design.system

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.TextStyle

// Pill is one filter in a row of them, such as a Space over the chat list (R-7): Material's filter chip, its name and,
// quieter, its count, on the page's quiet fill with no outline, and on the accent once chosen. count is the filter's
// unread count, left out at none.
@Composable
fun Pill(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    count: Int? = null,
) {
    val colors = TelephoneTheme.colors
    FilterChip(
        selected = selected,
        onClick = onClick,
        modifier = modifier,
        label = {
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Space.x1)) {
                Text(label, style = Tokens.Typography.smallButton, maxLines = 1)
                if (count != null && count > 0) {
                    Text(
                        formatCount(count),
                        style = Tokens.Typography.smallButton.merge(TextStyle(fontFeatureSettings = TABULAR)),
                        color = if (selected) colors.textOnAccentSecondary else colors.textSecondary,
                    )
                }
            }
        },
        shape = CircleShape,
        colors =
            FilterChipDefaults.filterChipColors(
                containerColor = colors.surfaceScreenInset,
                labelColor = colors.textPrimary,
                selectedContainerColor = colors.accentFill,
                selectedLabelColor = colors.textOnAccent,
            ),
        border = null,
    )
}

// PillBar is the row of filter pills under the chat list's search field (R-7): as wide as its container, it scrolls
// sideways, is at least the hit target high with the pills centred in it, ends with the add button, and dissolves into
// its surface at its end while more pills follow, and only then.
@Composable
fun PillBar(
    addLabel: String,
    onAdd: () -> Unit,
    modifier: Modifier = Modifier,
    pills: @Composable RowScope.() -> Unit,
) {
    val colors = TelephoneTheme.colors
    val scroll = rememberScrollState()
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .fadeEnd(scroll)
                .horizontalScroll(scroll)
                .heightIn(min = Tokens.Size.hit)
                .padding(horizontal = Tokens.Layout.screenMarginList),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Space.x2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        pills()
        FilledIconButton(
            onClick = onAdd,
            modifier = Modifier.size(Tokens.Size.pill),
            colors =
                IconButtonDefaults.filledIconButtonColors(
                    containerColor = colors.surfaceScreenInset,
                    contentColor = colors.textPrimary,
                ),
        ) {
            Icon(Symbols.add, contentDescription = addLabel)
        }
    }
}

// The bar dissolves into its surface over its last stretch while it can scroll on, and less as it nears its end, so
// the last pill and the add button are whole once they are in view. It reads the scroll while it draws, so a scroll
// redraws it and recomposes nothing.
private fun Modifier.fadeEnd(scroll: ScrollState) =
    graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
        drawContent()
        val fade = Tokens.Layout.chipBarEndFade.toPx()
        val strength = ((scroll.maxValue - scroll.value) / fade).coerceIn(0f, 1f)
        if (strength > 0f) {
            drawRect(
                Brush.horizontalGradient(
                    listOf(Color.Black, Color.Black.copy(alpha = 1f - strength)),
                    startX = size.width - fade,
                    endX = size.width,
                ),
                blendMode = BlendMode.DstIn,
            )
        }
    }

@BoardPreviews
@Composable
private fun PillPreview() {
    Board(Page.Screen) {
        Sample("All chosen; Spaces with their unread counts; the add button last") {
            PillBar(addLabel = "New Space", onAdd = {}) {
                Pill("All", selected = true, onClick = {}, count = 4)
                Pill("Family", selected = false, onClick = {}, count = 12)
                Pill("Office", selected = false, onClick = {})
                Pill("Book club", selected = false, onClick = {}, count = 1)
                Pill("Garden", selected = false, onClick = {})
            }
        }
        Sample("A Space chosen") {
            PillBar(addLabel = "New Space", onAdd = {}) {
                Pill("All", selected = false, onClick = {}, count = 4)
                Pill("Family", selected = true, onClick = {}, count = 12)
            }
        }
    }
}
