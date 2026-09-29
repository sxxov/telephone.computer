export type MessageRef = {
  conversationId: string;
  sentAt: number;
  senderId: string;
  body: string;
};

export type MessageSelector = (message: r<MessageRef>) => boolean;

export type ScanResult = {
  count: number;
  newestAt: number;
  bodyChars: number;
};

export function scanMessages(
  messages: r<MessageRef[]>,
  conversationId: string,
  selector: r<MessageSelector>,
  out: wr<ScanResult>,
): number {
  let count = 0;
  let newestAt = 0;
  let bodyChars = 0;

  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (
      message !== undefined &&
      message.conversationId === conversationId &&
      selector(message)
    ) {
      count++;
      newestAt = Math.max(newestAt, message.sentAt);
      bodyChars += message.body.length;
    }
  }

  out.count = count;
  out.newestAt = newestAt;
  out.bodyChars = bodyChars;
  return count;
}
