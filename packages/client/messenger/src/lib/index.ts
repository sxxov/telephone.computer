// The app's shared helpers (RFC §8.1): one owner for each job a feature used to write for itself.
// Everything here runs without React Native, so logic and its tests may import it. The helpers that
// call the device (`lib/platform/{haptic,clipboard,share,settings,platform}`) are imported by their own path.
export * from "./copy";
export * from "./format";
export * from "./names";
export * from "./network";
export * from "./platform/store";
export * from "./platform/text";
export * from "./query/usePagedRead";
