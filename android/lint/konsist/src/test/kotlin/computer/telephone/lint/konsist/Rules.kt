package computer.telephone.lint.konsist

import com.lemonappdev.konsist.api.declaration.KoFileDeclaration
import com.lemonappdev.konsist.api.provider.KoLocationProvider
import computer.telephone.lint.marks.Finding

// The architecture rules. Each takes Kotlin files and returns what it finds, at the file's absolute path; every public
// function here is one, and rules switches it on.
val rules: List<(List<KoFileDeclaration>) -> List<Finding>> = listOf(::featurePackage, ::featureImport, ::featureAlias)

// FeaturePackage: a feature module's code is in its own package, computer.telephone.feature.<area> or below it, so its
// name says which module it is in.
fun featurePackage(files: List<KoFileDeclaration>): List<Finding> =
    files.mapNotNull { file ->
        val own = area(file.path)?.let { "computer.telephone.feature.$it" } ?: return@mapNotNull null
        val name = file.packagee?.name.orEmpty()
        if (name == own || name.startsWith("$own.")) return@mapNotNull null
        Finding(file.packagee?.let(::at) ?: "${file.path}:1", "FeaturePackage: $name is not in $own")
    }

// FeatureImport: a feature module reaches the core only through core-client's CoreAPI and makes no platform check
// (RFC 6.5), so it imports no other feature, nothing of core-binding or the bound core, and not android.os.Build, which
// an import could rename past detekt's PlatformCheck.
fun featureImport(files: List<KoFileDeclaration>): List<Finding> =
    files.flatMap { file ->
        val area = area(file.path) ?: return@flatMap emptyList()
        file.imports.mapNotNull { import ->
            forbidden(import.name, area)?.let { Finding(at(import), "FeatureImport: ${import.name} $it") }
        }
    }

// What a feature module may not import, by prefix, and why. Another feature's package is the fourth.
private val forbiddenImports =
    mapOf(
        "computer.telephone.corebinding." to "is the bound core's: call core-client's CoreAPI",
        "computer.telephone.core." to "is the bound core's: call core-client's CoreAPI",
        "android.os.Build" to "makes a platform check: designsystem absorbs the difference",
    )

private fun forbidden(
    name: String,
    area: String,
): String? {
    val feature = "computer.telephone.feature."
    if (name.startsWith(feature) && !name.startsWith("$feature$area.")) return "is another feature's"
    return forbiddenImports.entries.firstOrNull { name.startsWith(it.key) }?.value
}

// FeatureAlias: detekt's rules know colours, dimensions and fonts by their names (Color, dp, FontFamily), so a feature
// module imports nothing from their packages under another name.
fun featureAlias(files: List<KoFileDeclaration>): List<Finding> =
    files.filter { area(it.path) != null }.flatMap { file ->
        file.imports.mapNotNull { import ->
            val alias = import.alias?.name ?: return@mapNotNull null
            if (unrenamed.none { import.name.startsWith(it) }) return@mapNotNull null
            Finding(at(import), "FeatureAlias: ${import.name} as $alias hides it from detekt's rules: use its name")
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
private fun area(path: String) = Regex("/feature/([^/]+)/").find(path)?.groupValues?.get(1)

// A declaration's file and line, from Konsist's path:line:column.
private fun at(declaration: KoLocationProvider) = declaration.location.substringBeforeLast(':')
