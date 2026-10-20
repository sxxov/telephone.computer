import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { ActivityLabel } from "../../components/ActivityLabel";
import {
  ConfirmDialog,
  type ConfirmDialogAction,
  type ConfirmDialogProps,
} from "../../components/ConfirmDialog";
import { Loading } from "../../components/Loading";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ProgressBar } from "../../components/ProgressBar";
import { SecondaryButton } from "../../components/SecondaryButton";
import { BottomSheet, SheetHandle } from "../../components/Sheet";
import { Snackbar } from "../../components/Snackbar";
import { Text } from "../../components/Text";
import { CORNER } from "../../theme/expressive";
import { useTheme } from "../../theme/useTheme";
import { Cluster, NOTHING, Note, Variant, Variants } from "../Demo";

const LONG_NOTE =
  "Ben said the client moved the review to Friday, so the slides are due Thursday and the rest of the schedule slides a day with them.";

export function LoadingPage() {
  return (
    <Variants>
      <Variant name="Indicator">
        <Loading label="Loading" />
      </Variant>
      <Variant name="Contained (Android: on its own container, for a wait over content)">
        <Loading label="Loading" contained />
      </Variant>
    </Variants>
  );
}

export function ActivityLabelPage() {
  return (
    <Variants>
      <Variant name="Body (on an empty page)">
        <ActivityLabel label="Reading chats…" />
      </Variant>
      <Variant name="Caption (under a list)">
        <ActivityLabel label="Reading more…" role="caption" />
      </Variant>
      <Variant name="Long label">
        <ActivityLabel label="Reading the 18,000 messages of the Office Q4 launch chat…" />
      </Variant>
    </Variants>
  );
}

export function ProgressBarPage() {
  return (
    <Variants>
      <Variant name="Not known yet (indeterminate)">
        <ProgressBar value={null} label="Importing chats" />
      </Variant>
      <Variant name="Empty, 40 percent, done">
        <ProgressBar value={0} label="Importing chats" />
        <ProgressBar value={0.4} label="Importing chats" />
        <ProgressBar value={1} label="Importing chats" />
      </Variant>
      <Variant name="Out of range is clamped">
        <ProgressBar value={1.6} label="Importing chats" />
      </Variant>
    </Variants>
  );
}

export function SnackbarPage() {
  const [shown, setShown] = useState(1);
  const message = (n: number) => `Saved to Family memories (${String(n)})`;
  return (
    <Variants>
      <Variant name="Message with an action (tap to show another)">
        <SecondaryButton
          label="Show a snackbar"
          onPress={() => setShown(shown + 1)}
        />
        <Snackbar
          message={message(shown)}
          action={{ label: "Undo", onPress: NOTHING }}
        />
      </Variant>
      <Variant name="Persistent, long message">
        <Snackbar
          message={LONG_NOTE}
          persistent
          action={{ label: "Retry", onPress: NOTHING }}
        />
      </Variant>
      <Variant name="No message shows nothing">
        <Snackbar message={null} />
      </Variant>
      <Note>
        iOS draws a quiet capsule with the message only: the action is a
        screen's button there.
      </Note>
    </Variants>
  );
}

export function BottomSheetPage() {
  const theme = useTheme();
  const { open: initial } = useLocalSearchParams<{ open?: string }>();
  const [open, setOpen] = useState(initial === "sheet");
  return (
    <Variants>
      <Variant name="A sheet over the page (tap to open; deep link ?open=sheet)">
        <SecondaryButton
          label="Open a bottom sheet"
          onPress={() => setOpen(true)}
        />
        <BottomSheet open={open} onDismiss={() => setOpen(false)}>
          <View style={{ padding: theme.space.lg, gap: theme.space.sm }}>
            <Text role="title">Message memories</Text>
            <Text role="body" color="mutedForeground">
              Ben said: Morning all, the client moved the review to Friday
            </Text>
          </View>
        </BottomSheet>
      </Variant>
      <Variant name="The top of a sheet route on Android: handle over a title">
        <View
          style={{
            backgroundColor: theme.tokens.popover,
            borderTopLeftRadius: CORNER.extraLarge,
            borderTopRightRadius: CORNER.extraLarge,
            paddingHorizontal: theme.space.lg,
            paddingBottom: theme.space.lg,
          }}
        >
          <SheetHandle />
          <Text role="title">Sources</Text>
        </View>
      </Variant>
    </Variants>
  );
}

type Kind = "simple" | "destructive" | "field" | "many" | "long";

function dialogOf(
  kind: Kind,
  text: string,
  on: r<{ close: () => void; setText: (text: string) => void }>,
): ConfirmDialogProps {
  const close = on.close;
  const action = (
    label: string,
    tone?: ConfirmDialogAction["tone"],
    disabled?: boolean,
  ): ConfirmDialogAction => ({
    label,
    onPress: close,
    ...(tone === undefined ? {} : { tone }),
    ...(disabled === true ? { disabled } : {}),
  });
  const base = { visible: true, onCancel: close } as const;
  switch (kind) {
    case "simple":
      return {
        ...base,
        title: "Stop importing?",
        message: "Chats already read stay in your Space.",
        actions: [action("Stop")],
      };
    case "destructive":
      return {
        ...base,
        title: "Unlink WhatsApp?",
        message: "Your Spaces keep what was read. You can link it again later.",
        actions: [action("Unlink", "destructive")],
      };
    case "field":
      return {
        ...base,
        title: "Invite by email",
        message: "They get a link to join this Space.",
        field: {
          label: "Email address",
          value: text,
          onChangeText: on.setText,
          autoCapitalize: "none",
        },
        actions: [action("Send invite")],
      };
    case "many":
      return {
        ...base,
        title: "Delete your account?",
        message: "Confirm that it is you.",
        actions: [
          action("Confirm with Apple", "provider"),
          action("Confirm with a code"),
          action("Delete now", "destructive", true),
        ],
      };
    case "long":
      return {
        ...base,
        title:
          "Remove the Office Q4 launch planning committee and its sub-teams?",
        message: LONG_NOTE,
        actions: [action("Remove from this Space", "destructive")],
        cancelLabel: "Keep the chat in the Space",
      };
  }
}

const KINDS: readonly { kind: Kind; label: string }[] = [
  { kind: "simple", label: "Simple" },
  { kind: "destructive", label: "Destructive" },
  { kind: "field", label: "With a text field" },
  { kind: "many", label: "Several actions, one disabled" },
  { kind: "long", label: "Long text" },
];

export function ConfirmDialogPage() {
  const { open } = useLocalSearchParams<{ open?: string }>();
  const first = KINDS.find((entry) => entry.kind === open)?.kind ?? null;
  const [kind, setKind] = useState<Kind | null>(first);
  const [text, setText] = useState("");
  const props: ConfirmDialogProps =
    kind === null
      ? { visible: false, title: "", actions: [], onCancel: NOTHING }
      : dialogOf(kind, text, { close: () => setKind(null), setText });
  return (
    <Variants>
      <Variant name="Tap one to ask it (deep link ?open=destructive and so on)">
        <Cluster>
          {KINDS.map((entry) => (
            <SecondaryButton
              key={entry.kind}
              variant="text"
              label={entry.label}
              onPress={() => setKind(entry.kind)}
            />
          ))}
        </Cluster>
      </Variant>
      <Note>
        iOS asks a destructive one as an action sheet, one with a text field as
        an alert with a field.
      </Note>
      <PrimaryButton
        label="Ask the destructive one"
        onPress={() => setKind("destructive")}
      />
      <ConfirmDialog {...props} />
    </Variants>
  );
}
