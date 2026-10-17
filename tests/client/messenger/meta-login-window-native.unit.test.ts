import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The native side of the Instagram and Messenger sign-in window (NU-13). Swift
// and Kotlin are not built per card (C124), so what a build cannot yet prove is
// pinned from the source: each platform empties every store the window fills,
// and each hands its cookie jar to the Go runtime when the connector opens.

const module = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/modules/connector-runtime/",
    import.meta.url,
  ),
);
const read = (path: string) => readFile(join(module, path), "utf8");
const kotlin = "android/src/main/java/computer/telephone/connectors/";

/** The body of the named Kotlin function, to its closing brace at the same indent. */
function body(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, signature).toBeGreaterThan(-1);
  const end = source.indexOf("\n    }\n", start);
  return source.slice(start, end);
}

test("Android empties the window's cookies, storage, HTTP cache and form data, on the main thread, before the call ends", async () => {
  const source = await read(`${kotlin}MetaLoginCookies.kt`);
  const clear = body(source, "override fun clearCookies()");
  for (const call of [
    "onMainThread",
    "clearCache(true)",
    "WebViewDatabase.getInstance(context).clearFormData()",
    "WebStorage.getInstance().deleteAllData()",
    "removeAllCookies",
  ])
    expect(clear, call).toContain(call);
  // The cookie manager reports last: its callback is what ends the call.
  expect(clear.indexOf("clearCache(true)")).toBeLessThan(
    clear.indexOf("removeAllCookies"),
  );
  expect(clear.indexOf("clearFormData()")).toBeLessThan(
    clear.indexOf("removeAllCookies"),
  );
  expect(clear).toContain("removeAllCookies { done(true) }");
});

test("iOS removes every website data type from the default store the window uses", async () => {
  const source = await read("ios/MetaLoginCookies.swift");
  expect(source).toContain("WKWebsiteDataStore.default()");
  expect(source).toContain("WKWebsiteDataStore.allWebsiteDataTypes()");
  expect(source).toContain("modifiedSince: Date(timeIntervalSince1970: 0)");
});

test("each platform reads only https pages and hands its jar to the Go runtime when a connector opens", async () => {
  const android = await read(`${kotlin}MetaLoginCookies.kt`);
  expect(android).toContain('pageURL.startsWith("https://")');
  expect(await read(`${kotlin}ConnectorRuntimeModule.kt`)).toContain(
    "handle.runtime.setCookieSource(MetaLoginCookies(context.applicationContext))",
  );
  expect(await read("ios/MetaLoginCookies.swift")).toContain(
    'url.scheme == "https"',
  );
  expect(await read("ios/ConnectorRuntimeModule.swift")).toContain(
    "runtime.setCookieSource(MetaLoginCookies.shared)",
  );
});
