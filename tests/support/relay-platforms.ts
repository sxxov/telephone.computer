import { randomUUID, verify } from "node:crypto";
import { createServer, type Http2Session } from "node:http2";

export type PlatformCall = {
  path: string;
  headers: Record<string, string>;
  body: string;
};
export type PlatformReply = {
  status: number;
  body?: string;
  headers?: Record<string, string>;
};

function stringEntries(headers: r<Record<string, unknown>>) {
  return Object.fromEntries(
    Object.entries(headers).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

/** Checks a JWT's signature with the PEM public key; returns its header and claims, or undefined when forged. */
export function readJwt(
  token: string,
  publicKey: string,
  algorithm: "ES256" | "RS256",
) {
  const [header = "", claims = "", signature = ""] = token.split(".");
  const signed = verify(
    "sha256",
    Buffer.from(`${header}.${claims}`),
    algorithm === "ES256"
      ? { key: publicKey, dsaEncoding: "ieee-p1363" }
      : publicKey,
    Buffer.from(signature, "base64url"),
  );
  if (!signed) return undefined;
  const decode = (part: string): Record<string, unknown> =>
    JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  return { header: decode(header), claims: decode(claims) };
}

/** A cleartext HTTP/2 server that answers like APNs: 200 by default, or the queued replies in turn. */
export async function startFakeApns() {
  const calls: PlatformCall[] = [];
  const replies: PlatformReply[] = [];
  const sessions = new Set<Http2Session>();
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      calls.push({
        path: request.url,
        headers: stringEntries(request.headers),
        body: Buffer.concat(chunks).toString("utf8"),
      });
      const reply = replies.shift() ?? { status: 200 };
      response.writeHead(reply.status, {
        "apns-id": randomUUID(),
        ...reply.headers,
      });
      response.end(reply.body ?? "");
    });
  });
  server.on("session", (session) => {
    sessions.add(session);
    session.on("close", () => sessions.delete(session));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("Fake APNs did not bind TCP");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    calls,
    reply: (next: r<PlatformReply>) => replies.push({ ...next }),
    sessions: () => sessions.size,
    /** Drops every open connection, as a GOAWAY or a network change would, and keeps listening. */
    drop: async () => {
      const closed = [...sessions].map(
        (session) =>
          new Promise<void>((resolve) => session.once("close", resolve)),
      );
      for (const session of sessions) session.destroy();
      await Promise.all(closed);
    },
    close: async () => {
      for (const session of sessions) session.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Google's token endpoint and FCM HTTP v1, recording what they receive. */
class FakeFcm {
  readonly calls: PlatformCall[] = [];
  readonly tokenCalls: PlatformCall[] = [];
  readonly replies: PlatformReply[] = [];
  readonly tokenReplies: PlatformReply[] = [];
  publicKey: string | undefined;
  #issued = 0;

  async token(request: Request): Promise<Response> {
    const body = await request.text();
    this.tokenCalls.push({
      path: "/token",
      headers: Object.fromEntries(request.headers),
      body,
    });
    const queued = this.tokenReplies.shift();
    if (queued !== undefined)
      return new Response(queued.body ?? "", { status: queued.status });
    const form = new URLSearchParams(body);
    if (
      form.get("grant_type") !==
        "urn:ietf:params:oauth:grant-type:jwt-bearer" ||
      this.publicKey === undefined ||
      readJwt(form.get("assertion") ?? "", this.publicKey, "RS256") ===
        undefined
    )
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    this.#issued++;
    return Response.json({
      access_token: `access-${this.#issued}`,
      expires_in: 3600,
      token_type: "Bearer",
    });
  }

  async send(request: Request): Promise<Response> {
    this.calls.push({
      path: new URL(request.url).pathname,
      headers: Object.fromEntries(request.headers),
      body: await request.text(),
    });
    const reply = this.replies.shift() ?? {
      status: 200,
      body: JSON.stringify({
        name: `projects/relay-test-project/messages/${randomUUID()}`,
      }),
    };
    return new Response(reply.body ?? "", {
      status: reply.status,
      headers: { "content-type": "application/json", ...reply.headers },
    });
  }
}

/** Google's token endpoint and FCM HTTP v1 on one loopback server. */
export function startFakeFcm() {
  const fake = new FakeFcm();
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) =>
      new URL(request.url).pathname === "/token"
        ? fake.token(request)
        : fake.send(request),
  });
  const origin = `http://127.0.0.1:${server.port}`;
  return {
    origin,
    base: `${origin}/v1/`,
    tokenUri: `${origin}/token`,
    calls: fake.calls,
    tokenCalls: fake.tokenCalls,
    /** The service account's PEM public key, which the token endpoint checks assertions with. */
    trust: (publicKey: string) => {
      fake.publicKey = publicKey;
    },
    reply: (next: r<PlatformReply>) => fake.replies.push({ ...next }),
    replyToken: (next: r<PlatformReply>) => fake.tokenReplies.push({ ...next }),
    close: () => server.stop(true),
  };
}
