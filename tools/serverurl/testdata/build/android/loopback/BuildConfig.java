// want "carries SERVER.URL http://localhost:8787: an app build talks to \[env\]'s TELEPHONE_SERVER, https://telephone-computer-staging-v3\.fly\.dev, over https"
// The local server's URL in a build no dev task made: on a phone, loopback is whatever listens on the phone.
package computer.telephone.app;

public final class BuildConfig {
  public static final String BUILD_TYPE = "debug";
  // Field from default config.
  public static final String SERVER_URL = "http://localhost:8787";
}
