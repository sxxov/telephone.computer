// lint/findings is what the rule sets in lint/ prove their rules with: one owner for the two checks each set's
// RulesTest makes over its src/test/fixtures. Only their tests depend on it.
plugins {
    id("telephone.jvm")
}

dependencies {
    implementation(kotlin("test"))
}
