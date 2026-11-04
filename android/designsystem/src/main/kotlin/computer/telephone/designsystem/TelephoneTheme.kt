package computer.telephone.designsystem

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.runtime.Composable

// The colour scheme of each appearance, made once.
private val light = materialColors(Tokens.light)
private val dark = materialColors(Tokens.dark)

// TelephoneTheme is the root of every screen and preview: Material 3 Expressive, light or dark as the system is, with
// the tokens' colours, type, corners and motion (Material.kt).
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun TelephoneTheme(content: @Composable () -> Unit) {
    MaterialExpressiveTheme(
        colorScheme = if (isSystemInDarkTheme()) dark else light,
        motionScheme = TelephoneMotion,
        shapes = materialShapes,
        typography = materialTypography,
        content = content,
    )
}
