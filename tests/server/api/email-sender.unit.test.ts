import { emailSender } from "@server/api/adapters/email";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";

// The email port's first adapter, Resend's HTTP API (C137 invite emails), over a fake fetch: no key, no network.

const MESSAGE = {
  to: "mei@example.test",
  subject: "Aisha invited you",
  text: "Hello",
  html: "<p>Hello</p>",
};

function sender(answers: readonly (() => Response)[], replyTo?: string) {
  const seen: Request[] = [];
  const bodies: unknown[] = [];
  const lines: string[] = [];
  const slept: number[] = [];
  let index = 0;
  const email = emailSender(
    {
      EMAIL_API_KEY: "test-key",
      EMAIL_FROM: "Invites <invites@example.test>",
      ...(replyTo === undefined ? {} : { EMAIL_REPLY_TO: replyTo }),
    },
    async (request) => {
      seen.push(request);
      bodies.push(await request.clone().json());
      return answers[Math.min(index++, answers.length - 1)]!();
    },
    createLogger({
      service: "api",
      strict: true,
      sink: (line) => lines.push(line),
    }),
    {
      attempts: 3,
      baseMs: 10,
      maxMs: 50,
      sleep: (ms) => {
        slept.push(ms);
        return Promise.resolve();
      },
    },
  );
  if (email === undefined) throw new Error("Expected the sender on");
  return { email, seen, bodies, lines, slept };
}

const signal = new AbortController().signal;

test("a send posts to Resend with the key, the idempotency key, both parts and the reply-to", async () => {
  const run = sender(
    [() => Response.json({ id: "email-1" })],
    "help@example.test",
  );
  expect(
    await run.email.send(MESSAGE, "invite-email:i-1:1000", signal),
  ).toEqual({
    kind: "sent",
  });
  const [request] = run.seen;
  expect(request!.url).toBe("https://api.resend.com/emails");
  expect(request!.method).toBe("POST");
  expect(request!.headers.get("authorization")).toBe("Bearer test-key");
  expect(request!.headers.get("idempotency-key")).toBe("invite-email:i-1:1000");
  expect(run.bodies[0]).toEqual({
    from: "Invites <invites@example.test>",
    to: ["mei@example.test"],
    subject: "Aisha invited you",
    text: "Hello",
    html: "<p>Hello</p>",
    reply_to: "help@example.test",
  });
  // Nothing about the message reaches a log line.
  expect(run.lines.some((line) => line.includes("mei@example.test"))).toBe(
    false,
  );
});

test("a rate limit or a server error is retried with the same idempotency key, honouring Retry-After", async () => {
  const run = sender([
    () => new Response("", { status: 429, headers: { "retry-after": "2" } }),
    () => new Response("", { status: 503 }),
    () => Response.json({ id: "email-1" }),
  ]);
  expect(await run.email.send(MESSAGE, "key-1", signal)).toEqual({
    kind: "sent",
  });
  expect(run.seen).toHaveLength(3);
  expect(
    new Set(run.seen.map((one) => one.headers.get("idempotency-key"))),
  ).toEqual(new Set(["key-1"]));
  // Retry-After (2 s) sets the first wait; the second is the backoff.
  expect(run.slept[0]).toBe(2000);
  expect(run.slept).toHaveLength(2);
  expect(JSON.stringify(run.bodies[0])).not.toContain("reply_to");
});

test("with no key or no From line the sender is off", () => {
  const request = () => Promise.resolve(new Response(""));
  const logger = createLogger({ service: "api", strict: true, sink: () => {} });
  expect(emailSender({}, request, logger)).toBeUndefined();
  expect(emailSender({ EMAIL_API_KEY: "k" }, request, logger)).toBeUndefined();
});

test("a refusal for good is told once, not retried, and a provider that stays down throws", async () => {
  const refused = sender([() => new Response("", { status: 422 })]);
  expect(await refused.email.send(MESSAGE, "key-2", signal)).toEqual({
    kind: "rejected",
    status: 422,
  });
  expect(refused.seen).toHaveLength(1);
  const down = sender([() => new Response("", { status: 500 })]);
  await expect(down.email.send(MESSAGE, "key-3", signal)).rejects.toMatchObject(
    {
      code: "email_unavailable",
    },
  );
  expect(down.seen).toHaveLength(3);
});
