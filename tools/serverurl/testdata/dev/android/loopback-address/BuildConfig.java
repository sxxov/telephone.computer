// dev:android's build at a loopback address, which adb reverse carries to this Mac's: allowed, so nothing to find.
package computer.telephone.app;

public final class BuildConfig {
  public static final String BUILD_TYPE = "debug";
  // Field from default config.
  public static final String SERVER_URL = "http://[::1]:8787";
}
