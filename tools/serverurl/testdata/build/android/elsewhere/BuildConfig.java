// want "carries SERVER.URL https://elsewhere\.example: an app build talks to \[env\]'s TELEPHONE_SERVER, https://telephone-computer-staging-v3\.fly\.dev, over https"
// https, but to a server that is not ours: from a task's own TELEPHONE_SERVER, an .xcconfig or a convention alike.
package computer.telephone.app;

public final class BuildConfig {
  public static final String BUILD_TYPE = "debug";
  // Field from default config.
  public static final String SERVER_URL = "https://elsewhere.example";
}
