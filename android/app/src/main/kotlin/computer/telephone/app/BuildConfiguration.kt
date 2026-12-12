package computer.telephone.app

import computer.telephone.core.client.DeviceDescription
import computer.telephone.core.client.DevicePlatform
import computer.telephone.core.client.ProcessKind
import computer.telephone.core.client.ProviderClients
import computer.telephone.core.client.StartRequest
import computer.telephone.feature.signin.SignInOffer

// makeStartRequest is everything of Start's request but the data directory, from the build's configuration: the server,
// the device as the platform names its model (never the name the person gave it), the provider client ids this build
// offers, and the local dev server's sign-in key, which only a debug build under dev:android holds (mise.toml). Every
// value is the build's own, so no id or key is written in Kotlin. The process is the app's: on Android the doorbell
// wakes the app's own core.
fun makeStartRequest(
    serverUrl: String,
    model: String,
    googleWebClientId: String,
    devSignInKey: String,
) = StartRequest(
    serverUrl = serverUrl,
    device = DeviceDescription(platform = DevicePlatform.ANDROID, model = model),
    identity = ProviderClients(googleWebClientId = googleWebClientId),
    devSignInKey = devSignInKey,
    process = ProcessKind.APP,
)

// makeSignInOffer is what the sign-in screen offers, from the same configuration: "Sign in as dev" only where Start
// holds the dev key, and the terms line only where both pages are named.
fun makeSignInOffer(
    googleWebClientId: String,
    devSignInKey: String,
    termsUrl: String,
    privacyUrl: String,
) = SignInOffer(
    googleWebClientId = googleWebClientId,
    devAvailable = devSignInKey.isNotEmpty(),
    termsUrl = termsUrl,
    privacyUrl = privacyUrl,
)
