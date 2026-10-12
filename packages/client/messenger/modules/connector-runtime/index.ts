import { requireNativeModule } from "expo";

interface ConnectorRuntimeNative {
  addListener(
    event: "onLocalChange",
    listener: wr<(change: unknown) => void>,
  ): { remove(): void };
  addListener(
    event: "onReadModelChange",
    listener: r<(event: r<{ change: unknown }>) => void>,
  ): { remove(): void };
  /**
   * The generated bridge (src/native/bridge.ts): one JSON request in, one
   * JSON response out, dispatched by the Go runtime of `network`.
   */
  call(network: string, method: string, request: string): Promise<string>;
  version(): string;
  open(network: string): Promise<string>;
  close(network: string): Promise<void>;
  sendLocalMessage(
    connectionId: string,
    generation: string,
    commandJson: string,
  ): Promise<string>;
  readLocalSendStatus(
    connectionId: string,
    generation: string,
    chatJson: string,
    commandId: string,
  ): Promise<string>;
  readLocalSendStatuses(
    connectionId: string,
    generation: string,
    chatJson: string,
    cursorJson: string,
    limit: number,
  ): Promise<string>;
  readLocalReplyTarget(
    connectionId: string,
    generation: string,
    sourceJson: string,
  ): Promise<string>;
  readLocalContext(
    network: string,
    connectionId: string,
    generation: string,
    accountId: string,
    query: string,
  ): Promise<string>;
  readWhatsAppPreparationLink(
    connectionId: string,
    generation: string,
    accountId: string,
  ): Promise<string>;
  preparePaidChatWindow(
    connectionId: string,
    generation: string,
    scope: string,
    expectedAfterSequence: string,
  ): Promise<string>;
  readPaidChatUpload(
    connectionId: string,
    generation: string,
    scope: string,
    windowId: string,
    subsetAfter: string,
    transport: string,
  ): Promise<string>;
  readSavedPaidChatUpload(
    connectionId: string,
    generation: string,
    controlOrigin: string,
    actorId: string,
    installationId: string,
    batchId: string,
  ): Promise<string>;
  recordPaidChatUploadResult(
    connectionId: string,
    generation: string,
    scope: string,
    batchId: string,
    bodySha256: string,
    transport: string,
    result: string,
  ): Promise<void>;
  listPendingPaidChatTerminals(
    connectionId: string,
    generation: string,
    controlOrigin: string,
    actorId: string,
    installationId: string,
    afterBatchId: string,
    limit: number,
  ): Promise<string>;
  recordPaidChatTerminal(
    connectionId: string,
    generation: string,
    controlOrigin: string,
    actorId: string,
    installationId: string,
    lookup: string,
    terminal: string,
  ): Promise<void>;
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
  startMetaLogin(
    network: string,
    connectionId: string,
    generation: string,
  ): Promise<string>;
  readMetaLoginStep(
    network: string,
    connectionId: string,
    generation: string,
    attemptId: string,
  ): Promise<string>;
  submitMetaLoginStep(network: string, submission: string): Promise<void>;
  cancelMetaLogin(
    network: string,
    connectionId: string,
    generation: string,
    attemptId: string,
  ): Promise<string>;
}

export const ConnectorRuntime =
  requireNativeModule<ConnectorRuntimeNative>("ConnectorRuntime");
