// want "carries no SERVER.URL serverurl can read: its line is not a String field of one plain literal"
// buildConfigField's value is Java source, so it can be an expression whose value no line of the file states.
package computer.telephone.app;

public final class BuildConfig {
  public static final String BUILD_TYPE = "debug";
  // Field from default config.
  public static final String SERVER_URL = "http" + "s://telephone-computer-staging-v3.fly.dev".substring(1);
}
