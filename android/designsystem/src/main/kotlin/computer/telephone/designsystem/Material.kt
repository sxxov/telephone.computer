package computer.telephone.designsystem

import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography

// Material 3 Expressive in the tokens (schema/design/tokens.yaml): its colour roles, type scale, corners and motion,
// so every system component draws the owner's values. Material has more roles than the design, so several of its roles
// take one token; none keeps Material's own value, whose tinted greys the design does not use (R-2, C135).

// materialColors gives each of Material's colour roles one appearance's token:
// - primary, secondary and tertiary are the accent, and their containers the highlight step: one monochrome accent;
// - the page is background and surface, and surfaceTint is the page too, so tonal elevation draws nothing (R-9);
// - the surface containers are the ladder's steps: a scrolled top app bar and the navigation bar on surfaceContainer
//   (the bar step); a bottom sheet, and Material 3 Expressive's grouped menus, on surfaceContainerLow (the sheet,
//   surface.modal.base); a dialog on surfaceContainerHigh (floating); a filled field on surfaceContainerHighest (the
//   inset). Where Material's choice is not the design's, designsystem's component sets the token itself (V2-23):
//   - a menu and a RichTooltip on surface.modal.base;
//   - the search field on surface.screen.inset, not the search bar's surfaceContainerHigh;
//   - a card on surface.screen.raised (surface.modal.raised in a sheet), never the filled card's
//     surfaceContainerHighest;
// - error is the destructive red, outline line.outline (a boundary a person must see, at 3:1), and outlineVariant the
//   separator;
// - scrim is the modal scrim, but Material's sheet and dialog replace its alpha with their own 0.32, so a sheet or
//   dialog passes scrimColor = scrimModal itself.
internal fun materialColors(c: TokenColors) =
    ColorScheme(
        primary = c.accentFill,
        onPrimary = c.textOnAccent,
        primaryContainer = c.stateSelected,
        onPrimaryContainer = c.textPrimary,
        inversePrimary = c.inverseAction,
        secondary = c.accentFill,
        onSecondary = c.textOnAccent,
        secondaryContainer = c.stateSelected,
        onSecondaryContainer = c.textPrimary,
        tertiary = c.accentFill,
        onTertiary = c.textOnAccent,
        tertiaryContainer = c.stateSelected,
        onTertiaryContainer = c.textPrimary,
        background = c.surfaceScreenBase,
        onBackground = c.textPrimary,
        surface = c.surfaceScreenBase,
        onSurface = c.textPrimary,
        surfaceVariant = c.surfaceScreenInset,
        onSurfaceVariant = c.textSecondary,
        surfaceTint = c.surfaceScreenBase,
        inverseSurface = c.inverseSurface,
        inverseOnSurface = c.inverseOnSurface,
        error = c.statusDestructive,
        onError = c.textOnDestructive,
        errorContainer = c.statusDestructiveWash,
        onErrorContainer = c.statusDestructive,
        outline = c.lineOutline,
        outlineVariant = c.lineSeparator,
        scrim = c.scrimModal,
        surfaceBright = c.surfaceFloating,
        surfaceDim = c.surfaceScreenBase,
        surfaceContainer = c.surfaceBarScreen,
        surfaceContainerHigh = c.surfaceFloating,
        surfaceContainerHighest = c.surfaceScreenInset,
        surfaceContainerLow = c.surfaceModalBase,
        surfaceContainerLowest = c.surfaceScreenRaised,
        primaryFixed = c.stateSelected,
        primaryFixedDim = c.stateSelected,
        onPrimaryFixed = c.textPrimary,
        onPrimaryFixedVariant = c.textSecondary,
        secondaryFixed = c.stateSelected,
        secondaryFixedDim = c.stateSelected,
        onSecondaryFixed = c.textPrimary,
        onSecondaryFixedVariant = c.textSecondary,
        tertiaryFixed = c.stateSelected,
        tertiaryFixedDim = c.stateSelected,
        onTertiaryFixed = c.textPrimary,
        onTertiaryFixedVariant = c.textSecondary,
    )

// Material's own styles, which each type role refines: what a role leaves unsaid, such as the font and its line height
// trimming, stays Material's.
private val material = Typography()

// materialTypography sets each type role on the Material style it is, and its strong weight on that style's emphasized
// variant. Two roles share a style where the design draws them alike (rowTitle and body, sectionHeader and tabLabel).
// Material's styles no role takes keep their values.
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
internal val materialTypography =
    with(Tokens.Typography) {
        Typography(
            displayLarge = material.displayLarge.merge(display),
            displayLargeEmphasized = material.displayLargeEmphasized.merge(displayStrong),
            headlineMedium = material.headlineMedium.merge(screenTitle),
            headlineMediumEmphasized = material.headlineMediumEmphasized.merge(screenTitleStrong),
            titleLarge = material.titleLarge.merge(heading),
            titleLargeEmphasized = material.titleLargeEmphasized.merge(headingStrong),
            titleMedium = material.titleMedium.merge(button),
            titleMediumEmphasized = material.titleMediumEmphasized.merge(buttonStrong),
            titleSmall = material.titleSmall.merge(sectionHeader),
            titleSmallEmphasized = material.titleSmallEmphasized.merge(sectionHeaderStrong),
            bodyLarge = material.bodyLarge.merge(body),
            bodyLargeEmphasized = material.bodyLargeEmphasized.merge(bodyStrong),
            bodyMedium = material.bodyMedium.merge(supporting),
            bodyMediumEmphasized = material.bodyMediumEmphasized.merge(supportingStrong),
            bodySmall = material.bodySmall.merge(caption),
            bodySmallEmphasized = material.bodySmallEmphasized.merge(captionStrong),
            labelLarge = material.labelLarge.merge(smallButton),
            labelLargeEmphasized = material.labelLargeEmphasized.merge(smallButtonStrong),
            labelSmall = material.labelSmall.merge(micro),
            labelSmallEmphasized = material.labelSmallEmphasized.merge(microStrong),
        )
    }

// materialShapes is Material 3 Expressive's corner scale, from the tokens.
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
internal val materialShapes =
    with(Tokens.Radius) {
        Shapes(
            extraSmall = RoundedCornerShape(materialExtraSmall),
            small = RoundedCornerShape(materialSmall),
            medium = RoundedCornerShape(materialMedium),
            large = RoundedCornerShape(materialLarge),
            extraLarge = RoundedCornerShape(materialExtraLarge),
            largeIncreased = RoundedCornerShape(materialLargeIncreased),
            extraLargeIncreased = RoundedCornerShape(materialExtraLargeIncreased),
            extraExtraLarge = RoundedCornerShape(materialExtraExtraLarge),
        )
    }

// TelephoneMotion is Material 3 Expressive's motion scheme from the tokens' springs: spatial ones move position and
// size, effects ones fade colour and opacity.
internal object TelephoneMotion : MotionScheme {
    override fun <T> defaultSpatialSpec(): FiniteAnimationSpec<T> = Tokens.Motion.spatialDefault()

    override fun <T> fastSpatialSpec(): FiniteAnimationSpec<T> = Tokens.Motion.spatialFast()

    override fun <T> slowSpatialSpec(): FiniteAnimationSpec<T> = Tokens.Motion.spatialSlow()

    override fun <T> defaultEffectsSpec(): FiniteAnimationSpec<T> = Tokens.Motion.effectsDefault()

    override fun <T> fastEffectsSpec(): FiniteAnimationSpec<T> = Tokens.Motion.effectsFast()

    override fun <T> slowEffectsSpec(): FiniteAnimationSpec<T> = Tokens.Motion.effectsSlow()
}
