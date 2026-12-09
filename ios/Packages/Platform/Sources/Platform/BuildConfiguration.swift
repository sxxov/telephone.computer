import CoreClient
import Foundation

/// BuildConfiguration is what the build gave the app through its Info.plist: the server the core talks to, the dev
/// sign-in key a dev build alone holds, the Google client the web sign-in uses and the legal pages the sign-in screen
/// links. mise.toml's [env] names each value and xcodebuild takes it as a build setting, so no id, key or address is
/// written in Swift. A value the build left unset reads empty, and the screen offers nothing that needs it.
public struct BuildConfiguration: Sendable {
    public let server: String
    public let devSignInKey: String
    public let googleIosClientId: String
    public let googleRedirectScheme: String
    public let termsURL: URL?
    public let privacyURL: URL?

    public init(
        server: String = "", devSignInKey: String = "", googleIosClientId: String = "",
        googleRedirectScheme: String = "",
        termsURL: URL? = nil, privacyURL: URL? = nil
    ) {
        self.server = server
        self.devSignInKey = devSignInKey
        self.googleIosClientId = googleIosClientId
        self.googleRedirectScheme = googleRedirectScheme
        self.termsURL = termsURL
        self.privacyURL = privacyURL
    }

    /// Reads the build's values from the bundle's Info.plist.
    public init(bundle: Bundle) {
        func read(_ key: String) -> String {
            bundle.object(forInfoDictionaryKey: key) as? String ?? ""
        }
        func readPage(_ key: String) -> URL? {
            let page = read(key)
            return page.isEmpty ? nil : URL(string: page)
        }
        self.init(
            server: read("TelephoneServer"), devSignInKey: read("TelephoneDevSignInKey"),
            googleIosClientId: read("TelephoneGoogleIosClientId"),
            googleRedirectScheme: read("TelephoneGoogleRedirectScheme"), termsURL: readPage("TelephoneTermsURL"),
            privacyURL: readPage("TelephonePrivacyURL"))
    }

    /// The client ids and scheme Start hands the core, or none when the build offers no Google.
    public var identity: ProviderClients? {
        guard !googleIosClientId.isEmpty, !googleRedirectScheme.isEmpty else { return nil }
        return ProviderClients(googleIosClientId: googleIosClientId, googleRedirectScheme: googleRedirectScheme)
    }

    /// Whether the build holds a dev sign-in key, which a dev build alone does: the screen offers "Sign in as dev".
    public var offersDevSignIn: Bool { !devSignInKey.isEmpty }
}
