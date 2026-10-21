import * as Sentry from "@sentry/react-native";
import type { ComponentType, ReactNode } from "react";
import { sentryOptions } from "../../sentry";

/**
 * Starts error reporting (C111): errors only, scrubbed. Without a DSN there is
 * no init. The root layout calls it once, when it loads.
 */
export function startMonitoring(): void {
  const options = sentryOptions(
    process.env.EXPO_PUBLIC_SENTRY_DSN_MESSENGER,
    __DEV__ ? "development" : "production",
  );
  if (options !== undefined) Sentry.init(options);
}

/** Reports an error the app survived (a font that did not load): content-free, scrubbed on its way out. */
export function reportError(error: unknown): void {
  Sentry.captureException(error);
}

/** The root component with the SDK's error boundary and navigation tracking around it. */
export function monitored(root: () => ReactNode): ComponentType {
  return Sentry.wrap(root);
}
