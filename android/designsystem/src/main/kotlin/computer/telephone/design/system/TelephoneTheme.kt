package computer.telephone.design.system

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalDensity

// The colour scheme of each appearance, made once.
private val light = makeMaterialColors(Tokens.light)
private val dark = makeMaterialColors(Tokens.dark)

// The tokens' colours of the appearance in force, which TelephoneTheme.colors reads.
private val localTokenColors = staticCompositionLocalOf { Tokens.light }

// TelephoneTheme is the root of every screen and preview: Material 3 Expressive, light or dark as the system is, with
// the tokens' colours, type, corners and motion (Material.kt, Motion.kt), and every colour token for what Material's
// roles do not name.
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun TelephoneTheme(content: @Composable () -> Unit) {
    val darkTheme = isSystemInDarkTheme()
    CompositionLocalProvider(localTokenColors provides if (darkTheme) Tokens.dark else Tokens.light) {
        MaterialExpressiveTheme(
            colorScheme = if (darkTheme) dark else light,
            motionScheme = TelephoneMotion,
            shapes = materialShapes,
            typography = materialTypography,
            content = content,
        )
    }
}

// TelephoneTheme.colors is every colour token of the appearance in force: the bubbles, the skeleton's ink and the
// Space colours, which Material's colour roles do not name, beside those it does.
object TelephoneTheme {
    val colors: TokenColors
        @Composable
        @ReadOnlyComposable
        get() = localTokenColors.current
}

// Whether the text is at the system's largest steps, where a row stacks what sits beside its words under them, as
// iOS's rows do at the accessibility sizes, so the words keep the width.
@Composable
@ReadOnlyComposable
internal fun largestText(): Boolean = LocalDensity.current.fontScale >= LARGEST_STEPS_FONT_SCALE

// The font scale the largest steps start at.
internal const val LARGEST_STEPS_FONT_SCALE = 1.5f
