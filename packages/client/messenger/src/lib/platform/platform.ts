import { Platform } from "react-native";
import type { PlatformName } from "./text";

/** The platform this build runs on, for logic that has no theme to ask (a screen reads it from the theme). */
export const PLATFORM: PlatformName = Platform.OS === "ios" ? "ios" : "android";
