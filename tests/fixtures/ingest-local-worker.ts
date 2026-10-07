import { readIngestConfig } from "../../packages/ingest/src/config.js";
import { createIngestServer } from "../../packages/ingest/src/server.js";
import { readFileSync, writeFileSync } from "node:fs";

/** Actual Bun worker entry used by the local lifecycle integration fixture. */
export function startLocalIngestWorker(
  env: r<Record<string, string | undefined>>,
) {
  const config = readIngestConfig(env);
  const controlCa = env.LOCAL_CONTROL_CA;
  const modelCallsPath = env.LOCAL_MODEL_CALLS_PATH;
  const worker = createIngestServer(
    config,
    async (url: string, init: re<RequestInit>): Promise<Response> => {
      if (new URL(url).origin !== config.controlOrigin)
        throw new Error(
          "Local lifecycle worker blocked external control egress",
        );
      if (controlCa === undefined) return fetch(url, init);
      const trustedInit: RequestInit & { tls: { ca: string } } = {
        ...init,
        tls: { ca: controlCa },
      };
      return fetch(url, trustedInit);
    },
    async (_url: string, init: re<RequestInit>): Promise<Response> => {
      if (modelCallsPath !== undefined) {
        const count = Number(readFileSync(modelCallsPath, "utf8"));
        if (!Number.isSafeInteger(count) || count < 0)
          throw new Error("Local model call counter is invalid");
        writeFileSync(modelCallsPath, String(count + 1), { mode: 0o600 });
      }
      const request = JSON.parse(String(init.body));
      const format = request.text?.format?.name;
      const outputText =
        format === "memory_extraction_v2"
          ? JSON.stringify({ candidate: null })
          : format === "replyability_v1"
            ? JSON.stringify({ replyable: true })
            : JSON.stringify({ text: "Synthetic local lifecycle reply" });
      return Response.json({
        object: "response",
        status: "completed",
        model: request.model,
        output: [
          {
            type: "message",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: outputText }],
          },
        ],
        usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 },
      });
    },
  );
  return worker;
}

if (import.meta.main) {
  try {
    const worker = startLocalIngestWorker(process.env);
    process.once("SIGINT", () => {
      void worker.close().catch(() => {
        process.exitCode = 1;
      });
    });
    process.once("SIGTERM", () => {
      void worker.close().catch(() => {
        process.exitCode = 1;
      });
    });
    console.log(`LISTENING ${worker.server.url}`);
  } catch {
    throw new Error("Local ingest worker failed during initialization");
  }
}
