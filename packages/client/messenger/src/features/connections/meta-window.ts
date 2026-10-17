import { useEffect, useRef, useState } from "react";
import { SIGN_IN_SETTLE_MS } from "../../limits";
import type { WebStep } from "./meta-stage";
import {
  pageAllowed,
  pageHost,
  signedInPage,
  timerScheduler,
  type Scheduler,
} from "./meta-web";

export type NavigationEvent = { url: string; loading: boolean };
export type LoadRequest = { url: string; isTopFrame?: boolean };

/**
 * What the sign-in window does as the page moves (NU-13), apart from how it
 * is drawn: the host the title shows, which addresses may open, when the
 * signed-in address finishes the sign-in, and a page that did not load. It
 * decides from addresses only; the page is never read.
 */
export function useSignInWindow(
  step: r<WebStep>,
  finish: () => void,
  scheduler: r<Scheduler> | undefined,
) {
  const page = step.web;
  const clock = scheduler ?? timerScheduler;
  const [host, setHost] = useState(pageHost(page.url) ?? "");
  const [blocked, setBlocked] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reloads, setReloads] = useState(0);
  const finishedAt = useRef("");
  const finishing = useRef<(() => void) | null>(null);
  // A finish the window did not hold the sign-in for may try again at the same address.
  useEffect(() => {
    if (step.notice !== undefined) finishedAt.current = "";
  }, [step.notice]);
  useEffect(() => () => finishing.current?.(), []);

  return {
    host,
    blocked,
    failed,
    reloads,
    /** Whether the window opens this address (the web view's own decision point). */
    admit: (request: r<LoadRequest>): boolean => {
      // A frame inside the page (a captcha, a widget) is the provider's page's own business.
      if (request.isTopFrame === false || request.url === "about:blank")
        return true;
      const allowed = pageAllowed(request.url, page.domains);
      setBlocked(!allowed);
      return allowed;
    },
    navigated: (event: r<NavigationEvent>) => {
      const next = pageHost(event.url);
      if (next !== null) setHost(next);
      if (
        event.loading ||
        finishedAt.current === event.url ||
        !signedInPage(event.url, page)
      )
        return;
      finishedAt.current = event.url;
      finishing.current?.();
      finishing.current = clock.after(SIGN_IN_SETTLE_MS, finish);
    },
    fail: (didNotLoad: boolean) => setFailed(didNotLoad),
    retry: () => {
      setFailed(false);
      setReloads(reloads + 1);
    },
  };
}
