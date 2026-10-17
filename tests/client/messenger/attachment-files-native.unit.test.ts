import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ATTACHMENT_COPIES_FOLDER } from "@common/contracts/native/attachment";
import { nativeBridge } from "@common/contracts/native/bridge";

// The native half of opening an attachment (NU-08): Swift presents Quick Look
// and Kotlin starts the chooser through the app's own file provider. They are
// compiled in a device build, which no unit test runs, so these tests hold the
// parts that must agree with each other and with the rest of the Android app:
// the provider's authority and the one folder it serves, the folder's name on
// every side, and the two platform calls on both platforms.

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);
const module = join(messenger, "modules/connector-runtime");
const android = join(module, "android/src/main");
const kotlin = join(android, "java/computer/telephone/connectors");
const read = (...path: readonly string[]) => readFile(join(...path), "utf8");

const manifest = await read(android, "AndroidManifest.xml");
const paths = await read(android, "res/xml/attachment_file_paths.xml");
const files = await read(kotlin, "attachments/AttachmentFiles.kt");
const swift = await read(module, "ios/AttachmentFilesPlatform.swift");
const manifestOfApp = await read(messenger, "package.json");
const androidModule = await read(kotlin, "ConnectorRuntimeModule.kt");
const iosModule = await read(module, "ios/ConnectorRuntimeModule.swift");

/** The `<provider>` elements of a manifest, each as the attributes of its opening tag. */
function providers(xml: string): Record<string, string>[] {
  return [...xml.matchAll(/<provider\b([^>]*)>/gu)].map((match) =>
    Object.fromEntries(
      [...(match[1] ?? "").matchAll(/android:(\w+)="([^"]*)"/gu)].map(
        (attribute) => [attribute[1] ?? "", attribute[2] ?? ""],
      ),
    ),
  );
}

test("the app's own file provider has an authority of its own, is not exported, and grants only what an intent names", () => {
  const found = providers(manifest);
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({
    name: "computer.telephone.connectors.attachments.AttachmentFileProvider",
    authorities: "${applicationId}.attachments",
    exported: "false",
    grantUriPermissions: "true",
  });
  expect(manifest).toContain('android:resource="@xml/attachment_file_paths"');
  // Android registers one provider per authority: no other piece of the app may claim `.fileprovider`, which
  // react-native-webview 13.16.1 declares, so no library that does is a dependency.
  expect(manifest).not.toContain(".fileprovider");
  expect(JSON.parse(manifestOfApp).dependencies).not.toHaveProperty(
    "@react-native-documents/viewer",
  );
  // Kotlin asks the provider by the same authority, built from the application id.
  expect(files).toContain('"${context.packageName}.attachments"');
});

test("the provider serves one folder of the app's cache and nothing else of its storage", () => {
  const elements = [...paths.matchAll(/<([a-z-]+-path)\b([^>]*)\/>/gu)].map(
    (match) => ({ tag: match[1], attributes: match[2] }),
  );
  expect(elements).toHaveLength(1);
  expect(elements[0]?.tag).toBe("cache-path");
  expect(elements[0]?.attributes).toContain(
    `path="${ATTACHMENT_COPIES_FOLDER}/"`,
  );
  for (const wider of ["root-path", "files-path", "external", "no-backup"])
    expect(paths).not.toContain(wider);
});

test("the folder of copies has one name, in the contract, the paths file, Kotlin and Swift", () => {
  expect(ATTACHMENT_COPIES_FOLDER).toBe("attachment-copies");
  expect(files).toContain(`COPIES_FOLDER = "${ATTACHMENT_COPIES_FOLDER}"`);
  expect(swift).toContain(`copiesFolder = "${ATTACHMENT_COPIES_FOLDER}"`);
});

test("Kotlin opens the copy through the chooser with read access for the app chosen, and refuses a file outside the folder", () => {
  expect(files).toContain("Intent.ACTION_VIEW");
  expect(files).toContain("Intent.FLAG_GRANT_READ_URI_PERMISSION");
  expect(files).toContain("Intent.createChooser");
  expect(files).toContain("FileProvider.getUriForFile");
  // The write grant and a persistable one are never asked for.
  expect(files).not.toContain("FLAG_GRANT_WRITE_URI_PERMISSION");
  expect(files).not.toContain("FLAG_GRANT_PERSISTABLE_URI_PERMISSION");
});

test("Swift previews the copy in Quick Look and refuses a file outside the folder, resolving links and dots first", () => {
  expect(swift).toContain("QLPreviewController");
  expect(swift).toContain("QLPreviewController.canPreview");
  expect(swift).toContain("resolvingSymlinksInPath()");
  expect(swift).toContain('file.hasPrefix(folder + "/")');
});

test("both platforms answer both calls, and clear the copies when the module starts", () => {
  for (const method of ["openFile", "clearAttachmentCopies"]) {
    expect(nativeBridge.platform).toHaveProperty(method);
    expect(androidModule).toContain(`"${method}"`);
    expect(iosModule).toContain(`"${method}"`);
  }
  expect(androidModule).toContain("OnCreate");
  expect(androidModule).toContain("AttachmentFiles.clearCopies");
  expect(iosModule).toContain("OnCreate");
  expect(iosModule).toContain("AttachmentFilesPlatform.clearCopies()");
});
