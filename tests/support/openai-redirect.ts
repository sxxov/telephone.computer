import { OPENAI_API_URL } from "@server/common/llm/openai";

// Preloaded into an API process that must never reach OpenAI (`bun --preload`, scripts/mobile-e2e-stack.ts):
// every request to OPENAI_API_URL goes to OPENAI_REDIRECT_URL instead, a fake model on loopback. The API's
// own model calls (memory search embeddings, embed_backfill) go through the global fetch; other requests are
// untouched.

const target = process.env.OPENAI_REDIRECT_URL;
if (target === undefined || !/^http:\/\/127\.0\.0\.1:\d+\/v1\/$/.test(target))
  throw new Error("OPENAI_REDIRECT_URL must be http://127.0.0.1:<port>/v1/");
const original = globalThis.fetch;

function redirected(
  input: string | URL | Request,
  init?: r<RequestInit>,
): Promise<Response> {
  // The Request constructor reads init and does not write it.
  const request = new Request(input, init as RequestInit | undefined);
  if (!request.url.startsWith(OPENAI_API_URL)) return original(request);
  return original(
    new Request(
      `${target}${request.url.slice(OPENAI_API_URL.length)}`,
      request,
    ),
  );
}

globalThis.fetch = Object.assign(redirected, {
  preconnect: original.preconnect,
});
