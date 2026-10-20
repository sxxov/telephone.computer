import { View } from "react-native";
import { Avatar } from "../../components/Avatar";
import { Text } from "../../components/Text";
import { ConfirmHost, useConfirm } from "../../form/ConfirmHost";
import { FormCustom } from "../../form/FormCustom";
import { FormPlain } from "../../form/FormPlain";
import { FormRow } from "../../form/FormRow";
import { FormScreen } from "../../form/FormScreen";
import { FormSection } from "../../form/FormSection";
import { useLocalSearchParams } from "expo-router";
import { useTheme } from "../../theme/useTheme";
import { NOTHING } from "../Demo";

const LONG_NOTE =
  "Ben said the client moved the review to Friday, so the slides are due Thursday and the rest of the schedule slides a day with them.";

export function FormScreenPage() {
  const { look } = useLocalSearchParams<{ look?: string }>();
  return (
    <FormScreen grouped={look === "grouped"}>
      <FormSection
        title="Chat apps"
        footer="Deep link ?look=grouped draws Google's Settings look on Android."
      >
        <FormRow
          title="WhatsApp"
          subtitle="+60 12-345 6789"
          onPress={NOTHING}
        />
        <FormRow title="Instagram" subtitle="@aisha" onPress={NOTHING} />
      </FormSection>
      <FormSection title="Devices">
        <FormRow title="Pixel 8" value="This phone" />
      </FormSection>
    </FormScreen>
  );
}

export function FormSectionPage() {
  return (
    <FormScreen>
      <FormSection>
        <FormRow title="No title and no footer" />
        <FormRow title="A second row" />
      </FormSection>
      <FormSection title="Title only">
        <FormRow title="A row" />
      </FormSection>
      <FormSection footer="A footer only: what the rows above do, in the quiet colour.">
        <FormRow title="A row" />
      </FormSection>
      <FormSection title="Title and footer" footer={LONG_NOTE}>
        <FormRow title="A row" />
        <FormRow title="Another row" />
        <FormRow title="A last row" />
      </FormSection>
    </FormScreen>
  );
}

export function FormPlainPage() {
  const theme = useTheme();
  return (
    <FormScreen>
      <FormPlain lead>
        <Text role="body" color="mutedForeground">
          Lead: the block under the large title, flush with it.
        </Text>
      </FormPlain>
      <FormSection title="A section">
        <FormRow title="A row" />
      </FormSection>
      <FormPlain>
        <View style={{ paddingTop: theme.space.sm }}>
          <Text role="callout" color="mutedForeground">
            A note between sections, lined up with the rows' text.
          </Text>
        </View>
      </FormPlain>
      <FormPlain flush>
        <Text role="callout" color="mutedForeground">
          Flush: lined up with the large title and the cards' edge. {LONG_NOTE}
        </Text>
      </FormPlain>
    </FormScreen>
  );
}

export function FormCustomPage() {
  return (
    <FormScreen>
      <FormSection title="A view of our own in a row">
        <FormCustom>
          <View style={{ flexDirection: "row", gap: 12, padding: 12 }}>
            <Avatar name="Aisha Rahman" size={44} />
            <Avatar name="Ben Tan" size={44} />
            <Avatar name="Mum" size={44} />
          </View>
        </FormCustom>
        <FormCustom>
          <View style={{ padding: 12 }}>
            <Text role="body">{LONG_NOTE}</Text>
          </View>
        </FormCustom>
      </FormSection>
    </FormScreen>
  );
}

function AskRows() {
  const ask = useConfirm();
  return (
    <FormSection
      title="Rows that ask first"
      footer="The one dialog sits beside the form, not in a row."
    >
      <FormRow
        tone="destructive"
        title="Unlink WhatsApp"
        onPress={() =>
          ask({
            title: "Unlink WhatsApp?",
            message: "Your Spaces keep what was read.",
            actions: [{ label: "Unlink", tone: "destructive", run: NOTHING }],
          })
        }
      />
      <FormRow
        title="Invite by email"
        onPress={() =>
          ask({
            title: "Invite by email",
            field: { label: "Email address", autoCapitalize: "none" },
            actions: [{ label: "Send invite", run: NOTHING }],
          })
        }
      />
    </FormSection>
  );
}

export function ConfirmHostPage() {
  return (
    <ConfirmHost>
      <FormScreen>
        <AskRows />
      </FormScreen>
    </ConfirmHost>
  );
}
