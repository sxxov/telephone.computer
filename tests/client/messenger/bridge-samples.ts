import {
  chatFeatureSamples,
  invalidChatFeatureRequests,
} from "./chat-feature-samples";
import { invalidSetupRequests, setupMethodSamples } from "./setup-samples";

// The samples of the bridge methods whose values live in their own files, so
// the bridge test keeps within the test file size bound as methods are added.

/** One valid request and response of each such method. */
export function allSamples(
  connection: r<object>,
  chatKey: string,
  event: r<object>,
) {
  return {
    ...setupMethodSamples(connection),
    ...chatFeatureSamples(connection, chatKey, event),
  };
}

/** Requests of those methods the bridge must refuse. */
export function allInvalid(connection: r<object>, chatKey: string) {
  return {
    ...invalidSetupRequests(connection, chatKey),
    ...invalidChatFeatureRequests(connection, chatKey),
  };
}
