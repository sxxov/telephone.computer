import { requireNativeModule } from "expo";

interface ConnectorRuntimeNative {
  addListener(
    event: "onLocalChange",
    listener: wr<(change: unknown) => void>,
  ): { remove(): void };
  addListener(
    event:
      | "onReadModelChange"
      | "onSyncStatusChange"
      | "onSetupStatusChange"
      | "onMetaLoginStep"
      | "onMediaChange"
      | "onPairingGuideChange",
    listener: r<(event: r<{ change: unknown }>) => void>,
  ): { remove(): void };
  /**
   * The generated bridge (src/native/bridge.ts): one JSON request in, one
   * JSON response out, dispatched by the Go runtime of `network`.
   */
  call(network: string, method: string, request: string): Promise<string>;
  /**
   * A generated platform call: answered by Swift or Kotlin with no connector
   * open, so it names no network.
   */
  callPlatform(method: string, request: string): Promise<string>;
  version(): string;
  open(network: string): Promise<string>;
  close(network: string): Promise<void>;
  /**
   * Starts the Go sync service for the open connector of `network`. The
   * native module reads the API session from the platform keychain itself,
   * so the session never passes through JavaScript.
   */
  startSync(network: string, origin: string, appVersion: string): Promise<void>;
  stopSync(network: string): Promise<void>;
  readEvents(
    network: string,
    connectionId: string,
    generation: string,
    accountId: string,
    after: string,
    limit: number,
  ): Promise<string>;
  readRecentEvents(
    network: string,
    connectionId: string,
    generation: string,
    accountId: string,
    before: string,
    limit: number,
  ): Promise<string>;
  listLinkedAccounts(
    network: string,
    connectionId: string,
    generation: string,
    afterAccountId: string,
    limit: number,
  ): Promise<string>;
  startWhatsAppPhoneLogin(
    connectionId: string,
    generation: string,
  ): Promise<string>;
  nextWhatsAppPhoneLoginStep(
    connectionId: string,
    generation: string,
    attemptId: string,
  ): Promise<string>;
  submitWhatsAppPhoneNumber(
    connectionId: string,
    generation: string,
    attemptId: string,
    phoneNumber: string,
  ): Promise<void>;
  cancelWhatsAppPhoneLogin(
    connectionId: string,
    generation: string,
    attemptId: string,
  ): Promise<void>;
}

export const ConnectorRuntime =
  requireNativeModule<ConnectorRuntimeNative>("ConnectorRuntime");
