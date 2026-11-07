package computer.telephone.lint.detekt

import org.jetbrains.kotlin.psi.KtCallExpression
import org.jetbrains.kotlin.psi.KtExpression
import org.jetbrains.kotlin.psi.KtNameReferenceExpression
import org.jetbrains.kotlin.psi.KtNullableType
import org.jetbrains.kotlin.psi.KtQualifiedExpression
import org.jetbrains.kotlin.psi.KtTypeReference
import org.jetbrains.kotlin.psi.KtUserType

// The names our rules read, as Kotlin reads them. The rules read names, not types: the detekt run (lint/detekt's
// JavaExec) passes no --classpath, so nothing resolves.

// The name an expression spells: a.b.c for names joined by dots, a call by its callee's, each as it is read, without
// backticks. Null for anything else.
internal fun KtExpression.spelled(): String? =
    when (this) {
        is KtNameReferenceExpression -> getReferencedName()
        is KtCallExpression -> calleeExpression?.spelled()
        is KtQualifiedExpression -> dotted(receiverExpression.spelled(), selectorExpression?.spelled())
        else -> null
    }

// The name a type spells, a.b.C, as an expression's is read: without backticks or type arguments.
internal fun KtUserType.spelled(): String? {
    val outer = qualifier ?: return referencedName
    return dotted(outer.spelled(), referencedName)
}

// The name a type reference spells, nullable or not, as a typealias or a supertype names it: android.util.Log in
// typealias L = android.util.Log?. Null for a function type, or anything else no name spells.
internal fun KtTypeReference.spelled(): String? {
    val element = typeElement.let { (it as? KtNullableType)?.innerType ?: it }
    return (element as? KtUserType)?.spelled()
}

private fun dotted(
    receiver: String?,
    selector: String?,
) = if (receiver == null || selector == null) null else "$receiver.$selector"
