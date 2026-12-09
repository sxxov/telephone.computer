package computer.telephone.feature.signin

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import computer.telephone.design.system.ContentSwitch
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.design.system.Tokens

// ExplainerSlot is the line above the buttons: the terms, or "Signing in…" while an attempt runs. Both are laid out
// always, one over the other, so the slot is as tall as the terms line whatever it shows and the buttons stay where
// they are. A build with no terms pages keeps the room, unseen.
@Composable
internal fun ExplainerSlot(
    signingIn: Boolean,
    offer: SignInOffer,
) {
    val colors = TelephoneTheme.colors
    val legal = offer.termsUrl.isNotEmpty() && offer.privacyUrl.isNotEmpty()
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        val terms = if (legal) makeTermsLine(offer) else null
        ContentSwitch(signingIn) { waiting ->
            if (waiting) {
                Text(
                    stringResource(R.string.sign_in_signing_in),
                    style = Tokens.Typography.caption,
                    color = colors.textSecondary,
                    textAlign = TextAlign.Center,
                )
            }
        }
        Text(
            terms ?: makeTermsRoom(),
            modifier =
                Modifier
                    .fillMaxWidth()
                    .then(if (signingIn || terms == null) Modifier.alpha(0f).clearAndSetSemantics {} else Modifier),
            style = Tokens.Typography.caption,
            color = colors.textSecondary,
            textAlign = TextAlign.Center,
        )
    }
}

// The terms line, its two pages as links in the sentence.
@Composable
private fun makeTermsLine(offer: SignInOffer) =
    buildAnnotatedString {
        val links = TextLinkStyles(SpanStyle(textDecoration = TextDecoration.Underline))
        val terms = stringResource(R.string.sign_in_terms)
        val privacy = stringResource(R.string.sign_in_privacy)
        val sentence = stringResource(R.string.sign_in_agree, terms, privacy)
        val first = sentence.indexOf(terms)
        val second = sentence.indexOf(privacy)
        append(sentence.substring(0, first))
        withLink(LinkAnnotation.Url(offer.termsUrl, links)) { append(terms) }
        append(sentence.substring(first + terms.length, second))
        withLink(LinkAnnotation.Url(offer.privacyUrl, links)) { append(privacy) }
        append(sentence.substring(second + privacy.length))
    }

// The room the terms line would take, as the same sentence unseen.
@Composable
private fun makeTermsRoom() =
    buildAnnotatedString {
        append(
            stringResource(
                R.string.sign_in_agree,
                stringResource(R.string.sign_in_terms),
                stringResource(R.string.sign_in_privacy),
            ),
        )
    }
