import { expect, test } from "bun:test";
import {
  storeLabel,
  storeOf,
} from "../../../packages/client/messenger/src/lib/platform/store";
import { platformText } from "../../../packages/client/messenger/src/lib/platform/text";

test("a platform says its own text, and the pure helpers need no React Native", () => {
  const texts = { ios: "in the App Store", android: "in Google Play" };
  expect(platformText(texts, "ios")).toBe("in the App Store");
  expect(platformText(texts, "android")).toBe("in Google Play");
});

test("each platform buys from its own store", () => {
  expect(storeOf("ios")).toBe("app_store");
  expect(storeOf("android")).toBe("google_play");
  expect(storeLabel("ios")).toBe("App Store");
  expect(storeLabel("android")).toBe("Google Play");
});
