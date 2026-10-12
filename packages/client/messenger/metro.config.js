// Sentry's Expo Metro config (guide step 3): Expo's defaults plus debug ids
// that tie the bundle to its source maps.
import sentryMetro from "@sentry/react-native/metro.js";

export default sentryMetro.getSentryExpoConfig(import.meta.dirname);
