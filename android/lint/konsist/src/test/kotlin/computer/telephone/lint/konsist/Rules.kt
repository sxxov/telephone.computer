package computer.telephone.lint.konsist

import com.lemonappdev.konsist.api.declaration.KoFileDeclaration
import com.lemonappdev.konsist.api.provider.KoLocationProvider
import computer.telephone.lint.findings.Finding

// The architecture rules. Each takes Kotlin files and returns what it finds, at the file's absolute path; every public
// function here is one, and rules switches it on.
val rules: List<
    (
        List<KoFileDeclaration>,
    ) -> List<Finding>,
> = listOf(::checkFeaturePackage, ::checkFeatureImport, ::checkFeatureAlias)

// FeaturePackage: a feature module's code is in its own package, computer.telephone.feature.<area> or below it, so its
// name says which module it is in.
fun checkFeaturePackage(files: List<KoFileDeclaration>): List<Finding> =
    files.mapNotNull { file ->
        val own = findArea(file.path)?.let { "computer.telephone.feature.$it" } ?: return@mapNotNull null
        val name = file.packagee?.name.orEmpty()
        if (name == own || name.startsWith("$own.")) return@mapNotNull null
        val message = "$name is not in $own"
        file.packagee?.let { makeFinding(it, "FeaturePackage", message) }
            ?: Finding(file.path, 1, "FeaturePackage", message)
    }

// FeatureImport: a feature module reaches the core only through core-client's CoreAPI (RFC 6.3), so it imports no
// other feature and nothing of core-binding or the bound core. Importing android.os.Build is detekt's PlatformCheck's.
fun checkFeatureImport(files: List<KoFileDeclaration>): List<Finding> =
    files.flatMap { file ->
        val area = findArea(file.path) ?: return@flatMap emptyList()
        file.imports.mapNotNull { import ->
            describeForbidden(import.name, area)?.let { makeFinding(import, "FeatureImport", "${import.name} $it") }
        }
    }

// What a feature module may not import, by prefix, and why. Another feature's package is the third. The bound core is
// gomobile's core.api, under the same core package as core-client's core.client, so each is named.
private val forbiddenImports =
    mapOf(
        "computer.telephone.core.binding." to "is the bound core's: call core-client's CoreAPI",
        "computer.telephone.core.api." to "is the bound core's: call core-client's CoreAPI",
    )

private fun describeForbidden(
    name: String,
    area: String,
): String? {
    val feature = "computer.telephone.feature."
    if (name.startsWith(feature) && !name.startsWith("$feature$area.")) return "is another feature's"
    return forbiddenImports.entries.firstOrNull { name.startsWith(it.key) }?.value
}

// FeatureAlias: detekt's rules know colours, dimensions and fonts by their names (Color, dp, FontFamily), so a feature
// module imports nothing from their packages under another name.
fun checkFeatureAlias(files: List<KoFileDeclaration>): List<Finding> =
    files.filter { findArea(it.path) != null }.flatMap { file ->
        file.imports.mapNotNull { import ->
            val alias = import.alias?.name ?: return@mapNotNull null
            if (unrenamed.none { import.name.startsWith(it) }) return@mapNotNull null
            makeFinding(import, "FeatureAlias", "${import.name} as $alias hides it from detekt's rules: use its name")
        }
    }

// The packages whose names detekt's RawColor, RawDimension and RawFont find.
private val unrenamed =
    listOf(
        "androidx.compose.ui.graphics.",
        "androidx.compose.ui.unit.",
        "androidx.compose.ui.text.font.",
        "android.graphics.",
    )

// The feature module a file is in, feature/<area>, or null outside one.
private fun findArea(path: String) = Regex("/feature/([^/]+)/").find(path)?.groupValues?.get(1)

// A rule's finding at a declaration's file and line, from Konsist's path:line:column.
private fun makeFinding(
    declaration: KoLocationProvider,
    rule: String,
    message: String,
): Finding {
    val at = declaration.location.substringBeforeLast(':')
    return Finding(at.substringBeforeLast(':'), at.substringAfterLast(':').toInt(), rule, message)
}
