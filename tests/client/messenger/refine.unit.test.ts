import { expect, test } from "bun:test";
import { parseResponse } from "@common/contracts/parse-response";
import { WorkerFrame } from "@common/contracts/ws/job-stream";
import { refinedFill } from "@common/contracts/ws/refine";
import { type } from "arktype";
import {
  ApiError,
  createApiClient,
  type ApiFetch,
} from "../../../packages/client/messenger/src/api/client";
import { routes } from "../../../packages/client/messenger/src/api/routes";
import { createSessionCookies } from "../../../packages/client/messenger/src/auth/session";
import {
  DraftStore,
  type DraftTicket,
} from "../../../packages/client/messenger/src/data/drafts";

// The magic wand's client contract (P3-07): a content-free request, a draft
// frame for the job's worker, and a `refined` answer the composer takes only
// for the draft revision it was asked about.

const ORIGIN = "https://api.example.test";
const chat = {
  network: "whatsapp" as const,
  accountId: "account-a",
  conversationId: "chat-a",
};
const request = {
  groupId: "group-a",
  chatKey: "c".repeat(64),
  targetKey: "a".repeat(64),
  draftRevision: 3,
};

function client(answer: () => Response) {
  const sent: { url: string; body: string | undefined }[] = [];
  const items = new Map<string, string>();
  const api = createApiClient({
    origin: ORIGIN,
    appVersion: "1.2.3",
    cookies: createSessionCookies(
      {
        getItemAsync: async (key: string) => items.get(key) ?? null,
        setItemAsync: async (key: string, value: string) => {
          items.set(key, value);
        },
        deleteItemAsync: async (key: string) => {
          items.delete(key);
        },
      },
      ORIGIN,
      () => 0,
    ),
    fetch: async (url: string, init: r<Parameters<ApiFetch>[1]>) => {
      sent.push({ url, body: init.body });
      return answer();
    },
    onEvent: () => undefined,
  });
  return { api, sent };
}

/** A worker frame as the device reads it off the job's socket. */
function frame(data: unknown) {
  const parsed = parseResponse(WorkerFrame, data);
  if (parsed instanceof type.errors || parsed.kind !== "refined")
    throw new Error("Expected a refined frame");
  return parsed;
}

/** What the composer shows after the wand's answer: filled only for the asked revision of an unchanged draft. */
function answer(drafts: r<DraftStore>, ticket: r<DraftTicket>, data: unknown) {
  const fill = refinedFill(frame(data), ticket.draftRevision);
  return fill.kind === "fill"
    ? (drafts.applyRefinement(ticket, fill.text)?.text ?? "discarded")
    : "stale";
}

test("the refine request is content-free and its answer is read leniently", async () => {
  const enqueued = client(() =>
    Response.json(
      { kind: "enqueued", jobId: "job-1", future: true },
      { status: 201 },
    ),
  );
  expect(await enqueued.api.call(routes.refine, request)).toEqual({
    kind: "response",
    status: 201,
    body: { kind: "enqueued", jobId: "job-1", future: true },
  } as never);
  expect(enqueued.sent).toEqual([
    {
      url: `${ORIGIN}/v2/suggestions/refine`,
      body: JSON.stringify(request),
    },
  ]);
  // The draft never goes to the API: a request carrying it is refused before sending.
  await expect(
    enqueued.api.call(routes.refine, { ...request, text: "my draft" }),
  ).rejects.toBeInstanceOf(ApiError);
  expect(enqueued.sent).toHaveLength(1);
  const later = client(() =>
    Response.json({ kind: "queued_elsewhere" }, { status: 409 }),
  );
  expect(await later.api.call(routes.refine, request)).toEqual({
    kind: "unsupported",
    status: 409,
  });
});

test("a revision fills the composer only for the draft revision it answers, and never over newer typing", () => {
  const drafts = new DraftStore();
  drafts.selectGroup("owner-a", chat, "group-a");
  drafts.setText("owner-a", chat, "ok i come at 8");
  const ticket = drafts.beginRefinement("owner-a", chat);
  if (ticket === null) throw new Error("Refinement ticket missing");
  const revised = (draftRevision: number) => ({
    kind: "refined",
    draftRevision,
    text: "Yes, I'll be there at 8!",
    future: "ignored",
  });

  // An answer for another (stale) draft revision is discarded.
  expect(answer(drafts, ticket, revised(ticket.draftRevision - 1))).toBe(
    "stale",
  );
  expect(drafts.read("owner-a", chat).text).toBe("ok i come at 8");
  // The answer for the asked revision fills the composer.
  expect(answer(drafts, ticket, revised(ticket.draftRevision))).toBe(
    "Yes, I'll be there at 8!",
  );

  // Typing while the job runs makes its answer stale, though it names the asked revision.
  const next = drafts.beginRefinement("owner-a", chat);
  if (next === null) throw new Error("Refinement ticket missing");
  drafts.setText("owner-a", chat, "Yes, I'll be there at 8! Cake too");
  expect(answer(drafts, next, revised(next.draftRevision))).toBe("discarded");
  expect(drafts.read("owner-a", chat).text).toBe(
    "Yes, I'll be there at 8! Cake too",
  );
});
