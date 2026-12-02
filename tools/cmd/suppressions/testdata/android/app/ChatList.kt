// Every Kotlin form of an annotation or comment that switches a linter's rules off, each marked. Under android/,
// SwiftLint's marker is no ban's: swiftlint:disable all
@file:Suppress("MagicNumber") // want "a @Suppress annotation \(Kotlin, detekt and ktlint obey it\) switches rules off"

package computer.telephone.app

import android.annotation.SuppressLint

@Suppress("UNUSED_PARAMETER") // want "a @Suppress annotation"
class ChatList(
    @kotlin.Suppress("unused") val unused: Int, // want "a @Suppress annotation"
) {
    @SuppressWarnings("MagicNumber") // want "a @SuppressWarnings annotation \(detekt and ktlint obey it\)"
    fun rows() = 3

    @SuppressLint("NewApi") // want "a @SuppressLint annotation \(Android Lint\) switches rules off"
    fun newest() = Unit

    //noinspection NewApi // want "a noinspection comment \(Android Lint\) switches rules off"
    fun older() = Unit

    // A comment may name SuppressLint, Suppress or tools:targetApi, and a function may suppress something by name.
    fun suppressNothing() = Unit
}
