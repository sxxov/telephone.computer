import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { type } from "arktype";
import { ChatKey } from "@common/contracts/primitives";
import { digest } from "@server/common/platform/digest";

const Vectors = type({
  vectors: type({
    name: "string",
    network: "string",
    accountId: "string",
    conversationId: "string",
    chatKey: ChatKey,
  }).array(),
});

// The connector runtime's Go ChatKey reads the same file
// (localmatrix/chatkey_test.go), so device and server keys agree.
test("shared chat key vectors match the server digest", async () => {
  const fixture = Vectors.assert(
    JSON.parse(
      await readFile(
        new URL("../../fixtures/chat-key.json", import.meta.url),
        "utf8",
      ),
    ),
  );
  expect(fixture.vectors.length).toBeGreaterThanOrEqual(8);
  for (const vector of fixture.vectors)
    expect(
      digest("chat_key.v1", [
        vector.network,
        vector.accountId,
        null,
        vector.conversationId,
      ]),
    ).toBe(vector.chatKey);
});
