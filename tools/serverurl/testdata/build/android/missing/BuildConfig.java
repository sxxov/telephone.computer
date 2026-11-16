// want "carries no SERVER.URL serverurl can read: 0 lines name SERVER.URL, not one"
// A variant whose field another build type's convention removed, or that AGP left out of the file.
package computer.telephone.app;

public final class BuildConfig {
  public static final boolean DEBUG = Boolean.parseBoolean("true");
  public static final String BUILD_TYPE = "debug";
}
