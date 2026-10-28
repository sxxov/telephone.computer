import { TRY_AGAIN } from "../../../lib/copy";
import { WebPage } from "../../../ui";
import type { MetaCopy } from "../meta-copy";
import type { WebStep } from "../meta-stage";
import { blockedNotice, type Scheduler } from "../meta-web";
import { useSignInWindow } from "../meta-window";

const NOT_SIGNED_IN =
  "You're not signed in yet. Finish signing in on the page, then tap Done.";

/** What the line over the page says: an error of ours first, then a sign-in not found, then a blocked page; none otherwise. */
function noticeOf(
  props: r<{ copy: MetaCopy; step: WebStep; error: string }>,
  blocked: boolean,
): { text: string; tone: "default" | "destructive" } | undefined {
  if (props.error !== "") return { text: props.error, tone: "destructive" };
  if (props.step.notice === "not_signed_in")
    return { text: NOT_SIGNED_IN, tone: "default" };
  return blocked
    ? { text: blockedNotice(props.copy.name), tone: "default" }
    : undefined;
}

/**
 * FTUE06 and FTUE07's sign-in (C132): the provider's own login page in the
 * kit's web page inside the app. The person signs in on it, with whatever
 * the provider asks for. This only frames it: the title is the page's host,
 * so the person sees whose page it is; Cancel leaves, and Done finishes when
 * the page does not say so itself. The page is never read or scripted, and
 * the connector reads the window's cookies on this phone from the
 * platform's own store. Only the sign-in's own pages open: https, on the
 * page's registered domains.
 */
export function MetaSignInWindow(
  props: r<{
    copy: MetaCopy;
    step: WebStep;
    busy: boolean;
    error: string;
    onFinish: () => void;
    onCancel: () => void;
    scheduler?: Scheduler;
  }>,
) {
  const page = props.step.web;
  const frame = useSignInWindow(props.step, props.onFinish, props.scheduler);
  const notice = noticeOf(props, frame.blocked);
  return (
    <WebPage
      testID="meta-sign-in-window"
      title={frame.host}
      source={{
        url: page.url,
        ...(page.userAgent === undefined ? {} : { userAgent: page.userAgent }),
      }}
      reloads={frame.reloads}
      close={{ label: "Cancel sign-in", onPress: props.onCancel }}
      done={{
        label: "Done",
        disabled: props.busy,
        busy: props.busy,
        onPress: props.onFinish,
      }}
      {...(notice === undefined ? {} : { notice })}
      {...(frame.failed
        ? {
            failed: {
              title: "The page did not load",
              body: "Check your connection, then try again.",
              action: { label: TRY_AGAIN, onPress: frame.retry },
            },
          }
        : {})}
      admit={frame.admit}
      onNavigated={frame.navigated}
      onLoadError={frame.fail}
    />
  );
}
