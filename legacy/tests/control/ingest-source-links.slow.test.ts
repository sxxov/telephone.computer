// Legacy request-body cancellation waits for its real five-second deadline; removed at P3-08.
import { expect, test } from "bun:test";
import { fixture, linkRows } from "./ingest-source-links.support.js";


test("source-link body read is cancelled on client abort or deadline", async () => {
  const app = await fixture();
  const cookie = await app.signIn("body-timeout@example.test");
  let enterRead: (() => void) | undefined;
  let streamCancelled = false;
  const readStarted = new Promise<void>((resolve: r<() => void>) => {
    enterRead = resolve;
  });
  const stalledBody = (): ReadableStream<Uint8Array> =>
    new ReadableStream<Uint8Array>({
      pull() {
        enterRead?.();
        return new Promise<void>(() => {});
      },
      cancel() {
        streamCancelled = true;
      },
    });
  const controller = new AbortController();
  const pending = app.handle(
    new Request(`${app.origin}/v1/ingest/source-links`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: stalledBody(),
      signal: controller.signal,
    }),
  );
  await readStarted;
  controller.abort();
  const aborted = await pending;
  expect(aborted.status).toBe(400);
  expect(await aborted.json()).toEqual({ error: "invalid_body" });
  expect(streamCancelled).toBe(true);

  enterRead = undefined;
  streamCancelled = false;
  const deadlineReadStarted = new Promise<void>((resolve: r<() => void>) => {
    enterRead = resolve;
  });
  const deadline = await app
    .handle(
      new Request(`${app.origin}/v1/ingest/source-links`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: stalledBody(),
      }),
    )
    .then(async (response: r<Response>) => {
      await deadlineReadStarted;
      return response;
    });
  expect(deadline.status).toBe(400);
  expect(await deadline.json()).toEqual({ error: "invalid_body" });
  expect(streamCancelled).toBe(true);
  expect(await linkRows(app)).toEqual({ connections: [], links: [] });
}, 10_000);
