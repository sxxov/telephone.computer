package computer.telephone.feature.sample

// ktlint over a feature module's Kotlin, with android/.editorconfig: each mark is a finding. A composable may be named
// like a type, any other function may not, and a line may be 120 columns, not ktlint_official's 140.
@Composable
fun Sample() {
    Text(text = "within the width")
}

fun Helper() = 1 // want "function-naming"

val sum = 1+2 // want "op-spacing"

val pair = listOf(1,2) // want "comma-spacing"

val tooLong = "a line past android/.editorconfig's max_line_length of 120 columns, which detekt holds too" // want "max-line-length"
