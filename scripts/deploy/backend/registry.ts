import { retry } from "@server/common/platform/retry";
import { type } from "arktype";
import { flyAuthToken, flyBuildWorkerImage } from "./commands";
import { guardName } from "./names";
import { writeEntries, type Deps } from "./steps";

// The worker image's digest, read from Fly's registry over HTTPS (no Docker daemon). The registry is asked for the
// manifest of the tag the build pushed and answers its digest in `Docker-Content-Digest`. The request is authorized with
// the owner's own Fly token, read in-process from `fly auth token`: it is held in memory and sent only in request headers
// to a fly.io host, never printed, logged or written to disk.

const REGISTRY_ORIGIN = "https://registry.fly.io";
/** The registry user the token is the password of (`docker login registry.fly.io -u x`). */
const REGISTRY_USER = "x";
/** What a tag may point at: an OCI index or a Docker manifest list (a multi-platform build), or a single manifest. */
const MANIFEST_TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const REQUEST_TIMEOUT_MS = 15_000;
const MANIFEST_ATTEMPTS = 5;
const MANIFEST_BASE_MS = 2_000;
const MANIFEST_MAX_MS = 16_000;
const MANIFEST_DEADLINE_MS = 120_000;
/** The largest sample `retry` accepts (it takes one in [0, 1)). */
const NO_JITTER = 0.999;
const TokenAnswer = type({
  "token?": "string > 0",
  "access_token?": "string > 0",
});

const basic = (token: string) =>
  `Basic ${Buffer.from(`${REGISTRY_USER}:${token}`).toString("base64")}`;

/** `Bearer realm="…",service="…"` as its scheme and parameters. */
function parseChallenge(header: string | null): {
  scheme: string;
  params: Map<string, string>;
} {
  const text = header ?? "";
  return {
    scheme: (text.split(/\s/, 1)[0] ?? "").toLowerCase(),
    params: new Map(
      [...text.matchAll(/(\w+)="([^"]*)"/g)].map((match) => [
        match[1] ?? "",
        match[2] ?? "",
      ]),
    ),
  };
}

/** The realm a registry names for its token, only when it is HTTPS on fly.io: the token is never sent anywhere else. */
function flyRealm(realm: string): URL {
  const url = new URL(realm);
  if (
    url.protocol !== "https:" ||
    !(url.hostname === "fly.io" || url.hostname.endsWith(".fly.io"))
  )
    throw new Error(
      `the registry's token endpoint ${url.origin} is not on fly.io`,
    );
  return url;
}

type Challenge = ReturnType<typeof parseChallenge>;

/** The Authorization header the registry's challenge asks for, with the owner's token as the credential. */
async function authorize(
  d: r<Deps>,
  challenge: r<Challenge>,
  token: string,
  repository: string,
): Promise<string> {
  if (challenge.scheme === "basic") return basic(token);
  const realm = challenge.params.get("realm");
  if (challenge.scheme !== "bearer" || realm === undefined)
    return `Bearer ${token}`;
  // A token service: the owner's token buys a short-lived bearer token for pulling this repository.
  const url = flyRealm(realm);
  url.searchParams.set(
    "service",
    challenge.params.get("service") ?? "registry.fly.io",
  );
  url.searchParams.set(
    "scope",
    challenge.params.get("scope") ?? `repository:${repository}:pull`,
  );
  const response = await d.http(url.href, {
    method: "GET",
    headers: { authorization: basic(token) },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const answer = response.ok ? TokenAnswer(await response.json()) : undefined;
  const bearer =
    answer === undefined || answer instanceof type.errors
      ? undefined
      : (answer.token ?? answer.access_token);
  if (bearer === undefined)
    throw new Error(
      `the registry's token endpoint answered ${response.status} without a token`,
    );
  return `Bearer ${bearer}`;
}

const head = (d: r<Deps>, url: string, authorization?: string) =>
  d.http(url, {
    method: "HEAD",
    headers: {
      accept: MANIFEST_TYPES,
      ...(authorization === undefined ? {} : { authorization }),
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

type Lookup = { kind: "found"; digest: string } | { kind: "missing" };

/** The manifest the registry has not served yet: retried, since a pushed manifest appears a few seconds late. */
class NotServedYet extends Error {}

/**
 * Looks tags up in one repository. The first request learns what the registry asks for and authorizes; the header is kept
 * for the later requests. A 404 is `missing`; any other status that is not a success is an error at once.
 */
function registryLookup(d: r<Deps>, app: string, token: string) {
  let authorization: string | undefined;
  let scheme = "none";
  return async (tag: string): Promise<Lookup> => {
    const url = `${REGISTRY_ORIGIN}/v2/${guardName(d.settings.env, app)}/manifests/${tag}`;
    let response = await head(d, url, authorization);
    if (authorization === undefined && response.status === 401) {
      const challenge = parseChallenge(
        response.headers.get("www-authenticate"),
      );
      scheme = challenge.scheme === "" ? "none" : challenge.scheme;
      authorization = await authorize(d, challenge, token, app);
      response = await head(d, url, authorization);
    }
    if (response.status === 404) return { kind: "missing" };
    if (!response.ok)
      throw new Error(
        `the registry answered ${response.status} to the manifest request for ${app}:${tag} (challenge: ${scheme})`,
      );
    const digest = response.headers.get("docker-content-digest") ?? "";
    if (!DIGEST.test(digest))
      throw new Error(
        `the registry sent no sha256 Docker-Content-Digest for ${app}:${tag}`,
      );
    return { kind: "found", digest };
  };
}

/** The one token `fly auth token` printed, or an error that never shows what it printed. */
function oneToken(output: string | undefined): string {
  const token = output?.trim() ?? "";
  if (token === "" || /[\r\n]/.test(token))
    throw new Error(
      "`fly auth token` did not print one token: is flyctl logged in?",
    );
  return token;
}

const manifestUrl = (app: string, tag: string) =>
  `${REGISTRY_ORIGIN}/v2/${app}/manifests/${tag}`;
const CREDENTIAL =
  "authorized with `fly auth token`, which is never printed or stored";

/**
 * Builds and pushes the worker image under `tag` on Fly's remote builder, unless the registry already has that tag: a
 * tag is a commit, so a rerun at the same commit costs no builder time and goes straight to pinning.
 */
export async function buildWorkerImage(
  d: r<Deps>,
  app: string,
  config: string,
  tag: string,
) {
  const token = await d.x.run(flyAuthToken());
  const found = await d.x.act(
    "read",
    `HEAD ${manifestUrl(app, tag)} (is ${tag} already built? a 404 says no; ${CREDENTIAL})`,
    () => registryLookup(d, app, oneToken(token))(tag),
  );
  if (found?.kind === "found")
    return d.x.note(
      `${app}:${tag} is already in the registry (${found.digest}); the build is skipped`,
    );
  await d.x.run(flyBuildWorkerImage(app, config, tag));
}

/**
 * Pins the image the build pushed under `tag` by digest: `WORKER_IMAGE=registry.fly.io/<app>@sha256:<digest>` in api.env
 * (replaced on every run, since each build is a new image), and `FLY_WORKER_APP`. A 404 is retried, 5 tries over about
 * 30 s: the registry serves a manifest pushed seconds earlier a little late. Any other status fails at once.
 */
export async function pinWorkerImage(d: r<Deps>, app: string, tag: string) {
  const token = await d.x.run(flyAuthToken());
  const digest = await d.x.act(
    "read",
    `HEAD ${manifestUrl(app, tag)} (the digest is Docker-Content-Digest; a 404 is retried ${MANIFEST_ATTEMPTS} times over about 30 s; ${CREDENTIAL})`,
    () => {
      const lookup = registryLookup(d, app, oneToken(token));
      return retry(
        async () => {
          const found = await lookup(tag);
          if (found.kind === "missing")
            throw new NotServedYet(
              `the registry still has no manifest for ${app}:${tag} after ${MANIFEST_ATTEMPTS} tries over about 30 s (404)`,
            );
          return found.digest;
        },
        {
          attempts: MANIFEST_ATTEMPTS,
          baseMs: MANIFEST_BASE_MS,
          maxMs: MANIFEST_MAX_MS,
          isRetryable: (error) => error instanceof NotServedYet,
          // One client, so no jitter: each wait is the whole backoff step (2, 4, 8 and 16 s).
          random: () => NO_JITTER,
          signal: AbortSignal.timeout(MANIFEST_DEADLINE_MS),
          ...(d.sleep === undefined ? {} : { sleep: d.sleep }),
        },
      );
    },
  );
  await writeEntries(
    d,
    "api",
    {
      WORKER_IMAGE: `registry.fly.io/${app}@${digest ?? "sha256:<digest>"}`,
      FLY_WORKER_APP: app,
    },
    ["WORKER_IMAGE", "FLY_WORKER_APP"],
    true,
  );
}
