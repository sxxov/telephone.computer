package computer.telephone.designsystem

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf

// The colour scheme of each appearance, made once.
private val light = materialColors(Tokens.light)
private val dark = materialColors(Tokens.dark)

// The token colours of the appearance in use, which TelephoneTheme provides.
private val LocalTokenColors = staticCompositionLocalOf { Tokens.light }

// TelephoneTheme is the root of every screen and preview: Material 3 Expressive, light or dark as the system is, with
// the tokens' colours, type, corners and motion (Material.kt).
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun TelephoneTheme(content: @Composable () -> Unit) {
    val darkTheme = isSystemInDarkTheme()
    CompositionLocalProvider(LocalTokenColors provides if (darkTheme) Tokens.dark else Tokens.light) {
        MaterialExpressiveTheme(
            colorScheme = if (darkTheme) dark else light,
            motionScheme = TelephoneMotion,
            shapes = materialShapes,
            typography = materialTypography,
            content = content,
        )
    }
}

// TelephoneTheme.colors is the appearance's token colours, for the roles Material's ColorScheme lacks, such as the
// conversation's ladder and the person's own bubble.
object TelephoneTheme {
    val colors: TokenColors
        @Composable
        @ReadOnlyComposable
        get() = LocalTokenColors.current
}
