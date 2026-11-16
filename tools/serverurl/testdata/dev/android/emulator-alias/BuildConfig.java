// want "carries SERVER.URL http://10\.0\.2\.2:8787: a dev build talks to \[env\]'s TELEPHONE_SERVER, https://telephone-computer-staging-v3\.fly\.dev, or to this Mac's loopback alone"
// The emulator's alias for the Mac: on a phone, whichever host on its network holds the address.
package computer.telephone.app;

public final class BuildConfig {
  public static final String BUILD_TYPE = "debug";
  // Field from default config.
  public static final String SERVER_URL = "http://10.0.2.2:8787";
}
