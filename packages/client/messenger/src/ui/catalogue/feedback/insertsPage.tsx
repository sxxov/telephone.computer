import { useEffect, useState } from "react";
import { FormRow, FormScreen, FormSection, PagedSection } from "../../index";
import type { PagedSectionProps } from "../../index";
import { NOTHING } from "../Demo";

/** When each late part arrives after the page opens: the group's rows, then a row in a group, then a whole group. */
const GROUP_AFTER_MS = 2500;
const ROW_AFTER_MS = 4500;
const SECTION_AFTER_MS = 6500;

/** True once `after` milliseconds have passed since the page opened. */
function useAfter(after: number): boolean {
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setPassed(true), after);
    return () => clearTimeout(timer);
  }, [after]);
  return passed;
}

const DEVICES = ["This phone", "Pixel 9", "iPad"] as const;

type Read = PagedSectionProps<string>["read"];

/** A paged read the demo answers: pending until the rows arrive, then three of them. */
function readOf(arrived: boolean): Read {
  return {
    items: arrived ? DEVICES : [],
    state: arrived ? "ready" : "pending",
    failed: false,
    hasMore: false,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  };
}

/**
 * The kit's one insert transition (T13's correction rule): a group that opens with more rows than its placeholders
 * stood for, a row that arrives in a group, and a group that arrives, each keep the rows above them where they are
 * and grow on one short spring while their content fades in. The page sets the three arrivals 2.5, 4.5 and 6.5 s
 * after it opens, over groups that stay to show what moves.
 */
export function InsertsPage() {
  const group = useAfter(GROUP_AFTER_MS);
  const row = useAfter(ROW_AFTER_MS);
  const section = useAfter(SECTION_AFTER_MS);
  return (
    <FormScreen>
      <PagedSection
        title="Devices: one placeholder, three rows"
        read={readOf(group)}
        skeleton={{
          leading: "tile",
          subtitle: true,
          trailing: ["chevron"],
          rows: 1,
          label: "Loading devices",
        }}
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
      <FormSection title="Memories: a row arrives">
        <FormRow
          title="Memories"
          trailing={{ kind: "value", value: "2", chevron: true }}
          onPress={NOTHING}
        />
        {row ? (
          <FormRow
            key="clear"
            title="Clear all memories"
            tone="destructive"
            onPress={NOTHING}
          />
        ) : null}
      </FormSection>
      {section ? (
        <FormSection title="Space: a group arrives">
          <FormRow title="Falcon team" onPress={NOTHING} />
          <FormRow
            title="Remove from Space"
            tone="destructive"
            onPress={NOTHING}
          />
        </FormSection>
      ) : null}
      <FormSection title="Privacy and security">
        <FormRow title="Disappearing messages" onPress={NOTHING} />
        <FormRow title="Block" tone="destructive" onPress={NOTHING} />
      </FormSection>
    </FormScreen>
  );
}
