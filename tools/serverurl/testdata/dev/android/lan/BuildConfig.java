// want "carries SERVER.URL http://192\.168\.1\.22:8787: a dev build talks to \[env\]'s TELEPHONE_SERVER, https://telephone-computer-staging-v3\.fly\.dev, or to this Mac's loopback alone"
package computer.telephone.app;

public final class BuildConfig {
  public static final String BUILD_TYPE = "debug";
  // Field from default config.
  public static final String SERVER_URL = "http://192.168.1.22:8787";
}
