package computer.telephone.design.system

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenuGroup
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenuPopup
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider

// What floats over a screen: Material's sheet, dialog and menu, each with the token Material does not take from the
// colour scheme. A sheet's and a dialog's window draw no snapshot, so only the menu's groups have a board.

// Sheet is a modal bottom sheet: Material's, on the sheet step, under the modal scrim, which Material's sheet otherwise
// draws at its own 0.32. A raised card inside it takes the modal ladder's raised step.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Sheet(
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    state: SheetState = rememberModalBottomSheetState(),
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = TelephoneTheme.colors
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        modifier = modifier,
        sheetState = state,
        shape = RoundedCornerShape(topStart = Tokens.Radius.sheet, topEnd = Tokens.Radius.sheet),
        containerColor = colors.surfaceModalBase,
        contentColor = colors.textPrimary,
        scrimColor = colors.scrimModal,
    ) {
        CompositionLocalProvider(localModal provides true) { content() }
    }
}

// Alert is a dialog that asks before something happens, or, with confirm alone, tells what just did not: Material's,
// whose dim is its window's, the theme's backgroundDimAmount (0.6), so it sets its window's dim to the modal scrim's.
// The dim is the window's black, so only the scrim's alpha carries over. Dismissing it outside its buttons is the
// dismiss action, or confirm's when it has none, since a notice has nothing to cancel.
@Composable
fun Alert(
    title: String,
    message: String,
    confirm: AlertAction,
    modifier: Modifier = Modifier,
    dismiss: AlertAction? = null,
) {
    val colors = TelephoneTheme.colors
    AlertDialog(
        onDismissRequest = (dismiss ?: confirm).onClick,
        modifier = modifier,
        confirmButton = { AlertButton(confirm) },
        dismissButton = dismiss?.let { { AlertButton(it) } },
        title = {
            ScrimDim()
            Text(title)
        },
        text = { Text(message) },
        containerColor = colors.surfaceFloating,
        titleContentColor = colors.textPrimary,
        textContentColor = colors.textSecondary,
    )
}

// One of an alert's buttons; a destructive one in the destructive red.
class AlertAction(
    val label: String,
    val destructive: Boolean = false,
    val onClick: () -> Unit,
)

@Composable
private fun AlertButton(action: AlertAction) {
    val colors = TelephoneTheme.colors
    TextButton(onClick = action.onClick) {
        Text(action.label, color = if (action.destructive) colors.statusDestructive else colors.textPrimary)
    }
}

// Sets the dialog window this is drawn in to dim what is behind it by the modal scrim's alpha.
@Composable
private fun ScrimDim() {
    val window = (LocalView.current.parent as? DialogWindowProvider)?.window
    val dim = TelephoneTheme.colors.scrimModal.alpha
    SideEffect { window?.setDimAmount(dim) }
}

// Menu is a menu of actions in Material 3 Expressive's groups, on the sheet step, anchored to what opened it.
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun Menu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    groups: List<List<MenuAction>>,
    modifier: Modifier = Modifier,
) {
    DropdownMenuPopup(expanded = expanded, onDismissRequest = onDismiss, modifier = modifier) {
        MenuGroups(groups, onDismiss)
    }
}

// One action in a menu: its words, its symbol, and whether it loses something, in the destructive red.
class MenuAction(
    val label: String,
    val symbol: ImageVector? = null,
    val destructive: Boolean = false,
    val onClick: () -> Unit,
)

// A menu's groups, a gap apart, each with its items' corners joined; an action closes the menu.
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun MenuGroups(
    groups: List<List<MenuAction>>,
    onDismiss: () -> Unit,
) {
    val colors = TelephoneTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(MenuDefaults.GroupSpacing)) {
        groups.forEachIndexed { index, group ->
            DropdownMenuGroup(
                shapes = MenuDefaults.groupShape(index, groups.size),
                containerColor = colors.surfaceModalBase,
            ) {
                group.forEachIndexed { item, action ->
                    val ink = if (action.destructive) colors.statusDestructive else colors.textPrimary
                    DropdownMenuItem(
                        text = { Text(action.label, color = ink) },
                        onClick = {
                            action.onClick()
                            onDismiss()
                        },
                        shape = MenuDefaults.itemShape(item, group.size).shape,
                        leadingIcon =
                            action.symbol?.let { symbol ->
                                { Icon(symbol, contentDescription = null, tint = ink) }
                            },
                    )
                }
            }
        }
    }
}

@BoardPreviews
@Composable
private fun MenuPreview() {
    Board(Page.Screen) {
        Sample("A chat's menu: its groups, the destructive one last") {
            Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList).width(MENU_WIDTH)) {
                MenuGroups(
                    listOf(
                        listOf(
                            MenuAction("Archive", Symbols.archive) {},
                            MenuAction("Mute", Symbols.notificationsOff) {},
                            MenuAction("Pin", Symbols.keep) {},
                        ),
                        listOf(MenuAction("Delete chat", Symbols.delete, destructive = true) {}),
                    ),
                    onDismiss = {},
                )
            }
        }
    }
}

// A menu's width on the board, as Material's menus open at it.
private val MENU_WIDTH = Tokens.Size.avatarHeader * 2
