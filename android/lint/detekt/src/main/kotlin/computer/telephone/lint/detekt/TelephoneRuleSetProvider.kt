package computer.telephone.lint.detekt

import computer.telephone.lint.detekt.rules.RawColor
import computer.telephone.lint.detekt.rules.RawDimension
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.RuleSet
import io.gitlab.arturbosch.detekt.api.RuleSetProvider

// TelephoneRuleSetProvider is our rule set, telephone: one rule per file in rules/, each switched on in detekt.yml.
class TelephoneRuleSetProvider : RuleSetProvider {
    override val ruleSetId = "telephone"

    override fun instance(config: Config) = RuleSet(ruleSetId, listOf(RawColor(config), RawDimension(config)))
}
