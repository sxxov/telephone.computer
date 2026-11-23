package computer.telephone.lint.detekt.rules

import computer.telephone.lint.detekt.Kept
import computer.telephone.lint.detekt.Lexicon
import computer.telephone.lint.detekt.Lexicon.Sense
import computer.telephone.lint.detekt.splitWords
import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.lexer.KtTokens
import org.jetbrains.kotlin.psi.KtBinaryExpression
import org.jetbrains.kotlin.psi.KtConstantExpression
import org.jetbrains.kotlin.psi.KtExpression
import org.jetbrains.kotlin.psi.KtIsExpression
import org.jetbrains.kotlin.psi.KtLambdaExpression
import org.jetbrains.kotlin.psi.KtNameReferenceExpression
import org.jetbrains.kotlin.psi.KtNamedDeclaration
import org.jetbrains.kotlin.psi.KtNamedFunction
import org.jetbrains.kotlin.psi.KtParenthesizedExpression
import org.jetbrains.kotlin.psi.KtPrefixExpression
import org.jetbrains.kotlin.psi.KtProperty
import org.jetbrains.kotlin.psi.KtReturnExpression
import org.jetbrains.kotlin.psi.psiUtil.containingClassOrObject

// VerbFirst: a function's name begins with a verb from tools/lint/verbs.txt, so the call site says what it does
// (proposal 0029, rule 1), held as tools/lint/verbs holds Go's. The names a framework or the language chooses are
// exempt: overrides, operators, @Composable functions and Modifier factories (Compose names both for what they draw,
// as SwiftUI does its views and modifiers), tests and their lifecycle, main, a factory named for the type it returns,
// and a zero-argument accessor of one field. A val a lambda initializes is judged as the function it is; a var holding
// one is a slot its owner fills, named for the event.
class VerbFirst(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Style,
            "A function's name begins with a verb from tools/lint/verbs.txt.",
            Debt.FIVE_MINS,
        )

    override fun visitNamedFunction(function: KtNamedFunction) {
        super.visitNamedFunction(function)
        val name = function.name ?: return
        val exempt = isMandated(function, name) || isFactory(function, name) || isAccessor(function)
        if (!exempt) {
            val method = function.receiverTypeReference != null || (!function.isTopLevel && !function.isLocal)
            judge(function, name, method, returnsBool(function))
        }
    }

    override fun visitProperty(property: KtProperty) {
        super.visitProperty(property)
        val lambda = property.initializer as? KtLambdaExpression ?: return
        val name = property.name ?: return
        val slot = property.isVar || property.isLocal || property.hasModifier(KtTokens.OVERRIDE_KEYWORD)
        if (!slot) {
            val body = lambda.bodyExpression?.statements?.singleOrNull()
            judge(property, name, property.receiverTypeReference != null || !property.isTopLevel, isBoolean(body))
        }
    }

    private fun judge(
        declaration: KtNamedDeclaration,
        name: String,
        method: Boolean,
        bool: Boolean,
    ) {
        val message = describeFault(name, method, bool)
        val entity = Entity.atName(declaration)
        if (message != null &&
            !kept.holds(
                name,
                entity.location.filePath.absolutePath
                    .toString(),
            )
        ) {
            report(CodeSmell(issue, entity, message))
        }
    }

    private companion object {
        val lexicon by lazy { Lexicon.load() }
        val kept by lazy { Kept.load() }

        // The annotations of a function a framework calls by its annotation, never by its name.
        val framework =
            setOf(
                "Composable",
                "Test",
                "ParameterizedTest",
                "Before",
                "After",
                "BeforeEach",
                "AfterEach",
                "BeforeClass",
                "AfterClass",
                "BeforeAll",
                "AfterAll",
            )

        val comparisons =
            setOf(
                KtTokens.EQEQ,
                KtTokens.EXCLEQ,
                KtTokens.EQEQEQ,
                KtTokens.EXCLEQEQEQ,
                KtTokens.LT,
                KtTokens.GT,
                KtTokens.LTEQ,
                KtTokens.GTEQ,
                KtTokens.ANDAND,
                KtTokens.OROR,
                KtTokens.IN_KEYWORD,
                KtTokens.NOT_IN,
            )

        // A method is judged against its receiver, so its name may end in Of: the receiver says what it is of.
        fun describeFault(
            name: String,
            method: Boolean,
            bool: Boolean,
        ): String? {
            val words = splitWords(name.trim('`'))
            val first = words.firstOrNull()
            return when {
                first == null -> {
                    null
                }

                !method && words.last() == "of" -> {
                    "$name is a bare xOf: make it a member or an extension of what it reads, or begin it with the " +
                        "verb that says what it does"
                }

                else -> {
                    when (lexicon.classify(first)) {
                        Sense.ACTING -> {
                            null
                        }

                        Sense.ASKING -> {
                            "$name begins with \"$first\", which asks a yes/no question, but does not declare a Boolean"
                                .takeUnless { bool }
                        }

                        Sense.VAGUE -> {
                            "$name begins with \"$first\", which names no action: begin with the verb that says " +
                                "what it does"
                        }

                        Sense.UNLISTED -> {
                            "$name does not begin with a verb from tools/lint/verbs.txt: name what it does, to what"
                        }
                    }
                }
            }
        }

        fun isMandated(
            function: KtNamedFunction,
            name: String,
        ) = function.hasModifier(KtTokens.OVERRIDE_KEYWORD) ||
            function.hasModifier(KtTokens.OPERATOR_KEYWORD) ||
            function.annotationEntries.any { it.shortName?.asString() in framework } ||
            function.receiverTypeReference?.text == "Modifier" ||
            (name == "main" && function.isTopLevel)

        // Kotlin's constructor-like factory, Finding(...): Finding, is named for the type it makes.
        fun isFactory(
            function: KtNamedFunction,
            name: String,
        ) = function.typeReference
            ?.text
            ?.substringBefore('<')
            ?.removeSuffix("?")
            ?.substringAfterLast('.') == name

        // An accessor returns a field of its class, a property or a constructor's val, and takes nothing.
        fun isAccessor(function: KtNamedFunction): Boolean {
            val owner = function.containingClassOrObject
            val body = function.bodyBlockExpression?.statements?.singleOrNull() ?: function.bodyExpression
            val returned = ((body as? KtReturnExpression)?.returnedExpression ?: body) as? KtNameReferenceExpression
            val fields =
                owner
                    ?.declarations
                    .orEmpty()
                    .filterIsInstance<KtProperty>()
                    .map { it.name } +
                    owner
                        ?.primaryConstructorParameters
                        .orEmpty()
                        .filter { it.hasValOrVar() }
                        .map { it.name }
            return function.valueParameters.isEmpty() &&
                function.receiverTypeReference == null &&
                returned?.getReferencedName() in fields
        }

        // A predicate declares Boolean, or its expression body is plainly one, since nothing here resolves types.
        fun returnsBool(function: KtNamedFunction): Boolean {
            val declared = function.typeReference?.text
            if (declared != null) return declared == "Boolean"
            return !function.hasBlockBody() && isBoolean(function.bodyExpression)
        }

        fun isBoolean(expression: KtExpression?): Boolean =
            when (expression) {
                is KtParenthesizedExpression -> isBoolean(expression.expression)
                is KtBinaryExpression -> expression.operationToken in comparisons
                is KtIsExpression -> true
                is KtPrefixExpression -> expression.operationToken == KtTokens.EXCL
                is KtConstantExpression -> expression.text == "true" || expression.text == "false"
                else -> false
            }
    }
}
