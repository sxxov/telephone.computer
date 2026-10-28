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
      ? { items: ["This phone"], state: "ready" as const, failed: false }
      : { items: [], state: "failed" as const, failed: true };
  return {
    ...(answered ? answer : { items: [], state: "pending", failed: false }),
    hasMore: false,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  };
}

const SKELETON = {
  leading: "tile",
  subtitle: true,
  trailing: ["chevron"],
  rows: 2,
  label: "Loading devices",
} as const;

/**
 * The shrink case of the kit's one insert transition (T13): a group that stood for two rows answers with one (the row
 * that stays keeps its place and its cover until it is revealed, then the extra placeholder closes on the spring), and a
 * group of two placeholders that answers with a failure row (both close and the failure row opens). The page sets the
 * answers 2.5 and 6 s after it opens, over a group that stays to show what moves.
 */
export function InsertsShrinkPage() {
  const one = useAfter(ONE_ROW_AFTER_MS);
  const failed = useAfter(FAILURE_AFTER_MS);
  return (
    <FormScreen>
      <PagedSection
        title="Devices: two placeholders, one row"
        read={readOf(one, "one row")}
        skeleton={SKELETON}
        noun="devices"
        empty="No devices."
        row={(name: r<string>) => ({
          key: name,
          title: name,
          subtitle: "Active now",
          leading: { kind: "icon", icon: "person" },
          trailing: { kind: "chevron" },
          onPress: NOTHING,
        })}
      />
      <PagedSection
        title="Devices: two placeholders, a failure row"
        read={readOf(failed, "failure")}
        skeleton={SKELETON}
        noun="devices"
        empty="No devices."
        row={(name: r<string>) => ({ key: name, title: name })}
      />
      <FormSection title="Privacy and security">
        <FormRow title="Disappearing messages" onPress={NOTHING} />
        <FormRow title="Block" tone="destructive" onPress={NOTHING} />
      </FormSection>
    </FormScreen>
  );
}
