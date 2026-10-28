import { useEffect, useState } from "react";
import { FormRow, FormScreen, FormSection, PagedSection } from "../../index";
import type { PagedSectionProps } from "../../index";
import { NOTHING } from "../Demo";

/** When each group answers after the page opens: with one row, then with a failure. */
const ONE_ROW_AFTER_MS = 2500;
const FAILURE_AFTER_MS = 6000;

/** True once `after` milliseconds have passed since the page opened. */
function useAfter(after: number): boolean {
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setPassed(true), after);
    return () => clearTimeout(timer);
  }, [after]);
  return passed;
}

type Read = PagedSectionProps<string>["read"];

/** A paged read the demo answers: pending, then `then`. */
function readOf(answered: boolean, then: "one row" | "failure"): Read {
  const answer =
    then === "one row"
      ? { items: ["Pixel 9"], state: "ready" as const, failed: false }
      : { items: [], state: "failed" as const, failed: true };
  return {
    ...(answered ? answer : { items: [], state: "pending", failed: false }),
    hasMore: false,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  };
}

/** No row count is known (`rows` "unknown", nothing remembered): the group holds one row's room in its first frame; its loader comes up after 300 ms. */
const UNKNOWN = {
  leading: "tile",
  subtitle: true,
  trailing: "button",
  button: { label: "Revoke", icon: "exit" },
  rows: "unknown",
  label: "Loading devices",
} as const;

/**
 * A group whose row count is unknown (Settings, Devices, the first time the phone opens it): "This phone" is real at once,
 * and the other phones' read draws nothing until it has lasted 300 ms, then one loader row in the next slot at the height
 * of a device row. The first answer's row, or the failure row, takes that slot while the loader fades out over it. The page
 * answers the first group with one row 2.5 s after it opens and the second with a failure after 6 s.
 */
export function InsertsUnknownPage() {
  const one = useAfter(ONE_ROW_AFTER_MS);
  const failed = useAfter(FAILURE_AFTER_MS);
  return (
    <FormScreen>
      <PagedSection
        title="Devices: no count known, one row"
        lead={{ title: "This phone", subtitle: "This device" }}
        read={readOf(one, "one row")}
        skeleton={UNKNOWN}
        noun="devices"
        empty="No devices."
        row={(name: r<string>) => ({
          key: name,
          title: name,
          subtitle: "Active now",
          leading: { kind: "tile", icon: "phone" },
          trailing: {
            kind: "button",
            label: "Revoke",
            icon: "exit",
            tone: "destructive",
            onPress: NOTHING,
          },
        })}
      />
      <PagedSection
        title="Devices: no count known, a failure row"
        lead={{ title: "This phone", subtitle: "This device" }}
        read={readOf(failed, "failure")}
        skeleton={UNKNOWN}
        noun="devices"
        empty="No devices."
        row={(name: r<string>) => ({ key: name, title: name })}
      />
      <FormSection title="Privacy and security">
        <FormRow title="Disappearing messages" onPress={NOTHING} />
      </FormSection>
    </FormScreen>
  );
}
