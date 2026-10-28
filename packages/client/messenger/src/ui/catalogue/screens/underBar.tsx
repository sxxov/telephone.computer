import { Stack } from "expo-router";
import { useState } from "react";
import {
  Box,
  FormRow,
  FormScreen,
  FormSection,
  SegmentedControl,
  UnderBar,
} from "../../index";
import { useBar } from "../../shell/ShellStack";
import { NOTHING } from "../Demo";

/** The shelves a gallery picks between. */
const SHELVES = [
  { key: "media", label: "Media 0" },
  { key: "links", label: "Links 2" },
  { key: "docs", label: "Docs 0" },
] as const;

/**
 * A control pinned above a list, on a page whose bar is transparent: on iOS it starts below the bar, with
 * the clock and the bar's buttons clear of it, and the list under it needs no room of its own.
 */
export function UnderBarPage() {
  const bar = useBar();
  const [shelf, setShelf] = useState<string>("links");
  return (
    <Box layout={{ flex: "fill" }}>
      <Stack.Screen options={{ title: "Media, Links and Docs", ...bar.form }} />
      <UnderBar>
        <SegmentedControl
          accessibilityLabel="Show"
          items={SHELVES}
          selected={shelf}
          onChange={setShelf}
          layout={{ margin: { horizontal: "screenMargin", vertical: "item" } }}
        />
      </UnderBar>
      <FormScreen>
        <FormSection title="Links">
          <FormRow title="telephone.computer" onPress={NOTHING} />
          <FormRow title="example.com/lunch" onPress={NOTHING} />
        </FormSection>
      </FormScreen>
    </Box>
  );
}
