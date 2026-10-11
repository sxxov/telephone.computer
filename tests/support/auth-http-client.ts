import { Agent, request as httpsRequest } from "node:https";
import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { AUTH_HTTP_MAX_SOCKETS } from "./limits";

type HttpInput = {
  method: string;
  headers: Record<string, string>;
  body?: string;
};

class AuthHttpClient {
  readonly #agent: Agent;
  readonly #ca: string;
  readonly #lifetime = new AbortController();

  constructor(ca: string) {
    this.#ca = ca;
    this.#agent = new Agent({
      keepAlive: true,
      maxSockets: AUTH_HTTP_MAX_SOCKETS,
      ca,
    });
  }

  #requestMessage(url: URL, input: r<HttpInput>): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const request = httpsRequest(
        url,
        {
          method: input.method,
          headers: {
            ...input.headers,
            ...(input.body === undefined
              ? {}
              : { "Content-Length": String(Buffer.byteLength(input.body)) }),
          },
          ca: this.#ca,
          agent: this.#agent,
          signal: this.#lifetime.signal,
        },
        (response) => {
          response.once("error", reject);
          resolve(response);
        },
      );
      request.once("error", reject);
      request.end(input.body);
    });
  }

  readonly request = async (
    url: URL,
    input: r<HttpInput>,
  ): Promise<Response> => {
    const response = await this.#requestMessage(url, input);
    try {
      if (response.statusCode === undefined)
        throw new Error("HTTPS response has no status");
      const headers = new Headers();
      for (let index = 0; index < response.rawHeaders.length; index += 2)
        headers.append(
          response.rawHeaders[index]!,
          response.rawHeaders[index + 1]!,
        );
      const options = {
        status: response.statusCode,
        ...(response.statusMessage === undefined
          ? {}
          : { statusText: response.statusMessage }),
        headers,
      };
      if (
        input.method === "HEAD" ||
        [204, 205, 304].includes(response.statusCode)
      ) {
        response.resume();
        return new Response(null, options);
      }
      const source: NodeReadableStream<Uint8Array> = Readable.toWeb(response);
      const reader = source.getReader();
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const next = await reader.read();
          if (next.done) controller.close();
          else controller.enqueue(next.value);
        },
        async cancel(reason: unknown) {
          try {
            await reader.cancel(reason);
          } finally {
            response.destroy();
          }
        },
      });
      return new Response(body, options);
    } catch (error) {
      response.destroy();
      throw error;
    }
  };

  readonly close = () => {
    this.#lifetime.abort();
    this.#agent.destroy();
  };
}

export function createAuthHttpClient(ca: string) {
  const client = new AuthHttpClient(ca);
  return { request: client.request, close: client.close };
}
