package computer.telephone.feature.signin

// SignInOffer is what this build offers a person to sign in with, from its build configuration.
data class SignInOffer(
    // The Web client id Credential Manager names as the token's audience; empty, the build offers no Google.
    val googleWebClientId: String,
    // Whether a debug build holds the local dev server's key, which adds "Sign in as dev".
    val devAvailable: Boolean,
    // The two pages the terms line links to. Until both are named the line is not drawn.
    val termsUrl: String,
    val privacyUrl: String,
)
