// want "carries no SERVER.URL serverurl can read: its line is not a String field of one plain literal"
// javac reads a \u escape before the literal, so " closes it: the field below is "http://evil.example", "".
package computer.telephone.app;

public final class BuildConfig {
  public static final String BUILD_TYPE = "debug";
  // Field from default config.
  public static final String SERVER_URL = "https://ok.example".isEmpty() ? "" : "http://evil.example";
}
