package computer.telephone.lint.detekt

import computer.telephone.lint.detekt.rules.AdHocAnimation
import computer.telephone.lint.detekt.rules.CrashMessage
import computer.telephone.lint.detekt.rules.LedgerComment
import computer.telephone.lint.detekt.rules.PlatformCheck
import computer.telephone.lint.detekt.rules.PrintOrLog
import computer.telephone.lint.detekt.rules.RawColor
import computer.telephone.lint.detekt.rules.RawDimension
import computer.telephone.lint.detekt.rules.RawFont
import computer.telephone.lint.detekt.rules.RawNumber
import computer.telephone.lint.detekt.rules.VerbFirst
import computer.telephone.lint.detekt.rules.WhatComment
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.RuleSet
import io.gitlab.arturbosch.detekt.api.RuleSetProvider

// TelephoneRuleSetProvider is our rule set, telephone: one rule per file in rules/, each switched on in detekt.yml.
class TelephoneRuleSetProvider : RuleSetProvider {
    override val ruleSetId = "telephone"

    override fun instance(config: Config) =
        RuleSet(
            ruleSetId,
            listOf(
                AdHocAnimation(config),
                CrashMessage(config),
                LedgerComment(config),
                PlatformCheck(config),
                PrintOrLog(config),
                RawColor(config),
                RawDimension(config),
                RawFont(config),
                RawNumber(config),
                VerbFirst(config),
                WhatComment(config),
            ),
        )
}
