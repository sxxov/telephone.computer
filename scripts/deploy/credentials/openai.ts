import { statusOf, verdictOf } from "./live";
import { tail, type Credential, type CredentialContext } from "./types";

// OpenAI (C81): the API's own key, the restricted key it hands each worker job (C118; staging may reuse the API's
// key, C133), and the optional monthly budget.

const OPENAI_KEY = /^sk-[A-Za-z0-9_-]{20,}$/;

function keyProblem(value: string): string | undefined {
  return OPENAI_KEY.test(value)
    ? undefined
    : "an OpenAI secret key starts with sk- and has no spaces";
}

/** `GET /v1/models` is free. A restricted key without the Models permission answers 403, which still proves it. */
async function verifyKey(value: string, context: r<CredentialContext>) {
  const status = await statusOf(context, "https://api.openai.com/v1/models", {
    authorization: `Bearer ${value}`,
  });
  return verdictOf(status, [200, 403], {
    401: "OpenAI does not accept this key (revoked, mistyped or from another organization)",
    429: "the key works, but the organization has no credit or hit a rate limit: add billing at platform.openai.com",
  });
}

const projectSteps = (kind: string) => [
  "Open https://platform.openai.com/settings/organization/projects and sign in.",
  `Create a project named telephone-computer-${kind} (or open it if it exists).`,
  "Billing: https://platform.openai.com/settings/organization/billing — add a payment method or credit; the key fails without it.",
];

export const OPENAI_CREDENTIALS: readonly Credential[] = [
  {
    key: "OPENAI_API_KEY",
    places: ["api"],
    title: "OpenAI API key (the API's own)",
    why: "The API embeds memories with it. Without it the API cannot start.",
    need: () => "required",
    input: "secret",
    guide: (profile) => [
      ...projectSteps(profile.kind),
      "Open https://platform.openai.com/api-keys, pick that project at the top, then Create new secret key.",
      "Owned by: Project. Name: api. Permissions: All. Create, then copy the key (it is shown once).",
      "Paste it below (it is not shown while you type).",
    ],
    problem: keyProblem,
    describe: (value) => `OpenAI key ${value.slice(0, 7)}${tail(value)}`,
    verify: verifyKey,
  },
  {
    key: "WORKER_LLM_API_KEY",
    places: ["api"],
    title: "OpenAI key for worker jobs (restricted)",
    why: "Each import job's machine gets this key and nothing else (C118). Staging may reuse the API's key (C133); production uses its own restricted key so a leaked job key can do little.",
    need: () => "required",
    input: "secret",
    guide: (profile) => [
      ...projectSteps(profile.kind),
      "In the project: Settings > Limits — under allowed models keep only gpt-6-luna and text-embedding-3-small, and set a monthly budget.",
      "Open https://platform.openai.com/api-keys, pick the project, Create new secret key.",
      "Owned by: Project. Name: workers. Permissions: Restricted — Model capabilities: Write; everything else: None.",
      "Copy the key and paste it below.",
    ],
    problem: (value, context) =>
      keyProblem(value) ??
      (context.profile.kind === "production" &&
      value === context.saved("OPENAI_API_KEY")
        ? "production uses a separate restricted key for workers (C118), not the API's key"
        : undefined),
    describe: (value) => `OpenAI key ${value.slice(0, 7)}${tail(value)}`,
    verify: verifyKey,
    found: (context) => {
      const api = context.saved("OPENAI_API_KEY");
      return context.profile.kind === "staging" && api !== ""
        ? { value: api, where: "the API's key (staging reuses it, C133)" }
        : undefined;
    },
  },
  {
    key: "LLM_BUDGET_USD",
    places: ["api"],
    title: "Monthly OpenAI budget (US$)",
    why: "At this spend in a calendar month (UTC) the API refuses new paid work; accepted jobs finish. Empty means no cap, which staging keeps (C133).",
    need: (profile) => (profile.kind === "production" ? "optional" : "unused"),
    input: "text",
    guide: () => [
      "Pick the most OpenAI usage you are willing to pay for in one month, in US dollars, for example 50.",
      "Also set the same budget on the OpenAI projects (Settings > Limits), which OpenAI enforces itself.",
    ],
    problem: (value) =>
      /^\d+(?:\.\d{1,6})?$/.test(value)
        ? undefined
        : "a number of dollars, like 50 or 12.5",
    describe: (value) => `US$${value} a month`,
  },
];
