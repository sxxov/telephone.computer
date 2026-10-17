import type { MetaWebPage } from "@common/contracts/connector";

// What the sign-in window may do (NU-13): it shows the provider's own page and
// follows the pages the provider's sign-in moves through, and nothing else.
// This decides from addresses only. The window's cookies are never read here:
// the connector reads them on this phone.

/** The host of an https address with no user name or odd port, or null for any other address. */
export function pageHost(address: string): string | null {
  const match = /^https:\/\/([a-z0-9.-]+)(?::443)?(?:[/?#]|$)/i.exec(address);
  return match?.[1]?.toLowerCase() ?? null;
}

/** Whether the window may open this address: https, on one of the sign-in's registered domains. */
export function pageAllowed(
  address: string,
  domains: readonly string[],
): boolean {
  const host = pageHost(address);
  if (host === null) return false;
  return domains.some(
    (domain: string) => host === domain || host.endsWith(`.${domain}`),
  );
}

/** Whether this address is the page the connector says a finished sign-in lands on. */
export function signedInPage(
  address: string,
  page: r<Pick<MetaWebPage, "finishedPattern">>,
): boolean {
  try {
    return new RegExp(page.finishedPattern).test(address);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // A pattern this engine cannot read finishes nothing: the person finishes with Done.
    return false;
  }
}

/** The window's reason for not opening an address the sign-in does not use. */
export function blockedNotice(name: string): string {
  return `Only ${name}'s own pages open here.`;
}

/**
 * How long the window waits after it reaches the signed-in address before it
 * finishes: the page sets its last cookies while it loads that address, and the
 * platform's cookie store takes a moment to hold them. A finish that came too
 * early only shows the "not signed in yet" notice; this keeps that rare.
 */
export const SETTLE_MS = 800;

/** Runs something later and can take it back; the window's clock, so a test needs no wait. */
export type Scheduler = {
  after(ms: number, run: () => void): () => void;
};

export const timerScheduler: Scheduler = {
  after: (ms: number, run: () => void) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};
