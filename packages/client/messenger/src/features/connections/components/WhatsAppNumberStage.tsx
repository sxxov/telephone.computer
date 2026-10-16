import { View } from "react-native";
import { FieldRow } from "../../../ui/components/FieldRow";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { SectionHeader } from "../../../ui/components/SectionHeader";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import type { StageAction, StageState } from "../whatsapp-stages";

/** The three stages of linking, as the overview lists them. */
const OVERVIEW = [
  ["Your number", "Tell us which WhatsApp number to link."],
  ["Open WhatsApp", "We show you exactly where to tap."],
  ["Enter the code", "Type the 8-character code we give you."],
] as const;

/** FTUE05, "Link WhatsApp": the three stages, and the number to link. */
export function WhatsAppNumberStage(
  props: r<{
    state: StageState;
    dispatch: (action: r<StageAction>) => void;
    valid: boolean;
    onBack: () => void;
    onPickCountry: () => void;
  }>,
) {
  const theme = useTheme();
  const { country } = props.state;
  const next = () => props.dispatch({ type: "continue" });
  return (
    <FirstRunPage
      title="Link WhatsApp"
      subtitle="It takes about a minute. You will switch to WhatsApp for one step, then come right back."
      onBack={props.onBack}
      actions={{
        primary: { label: "Continue", disabled: !props.valid, onPress: next },
      }}
    >
      <ListGroup inset="icon">
        {OVERVIEW.map(([title, detail], index: number) => (
          <ListRow
            key={title}
            leading={<IconTile round label={String(index + 1)} />}
            title={title}
            subtitle={detail}
            accessibilityLabel={`Step ${String(index + 1)}, ${title}. ${detail}`}
          />
        ))}
      </ListGroup>
      <SectionHeader title="Your WhatsApp number" />
      <ListGroup footer="We only use your number to get your link code from WhatsApp. We never message your contacts.">
        <ListRow
          title="Country code"
          value={`${country.name} +${country.dial}`}
          chevron
          accessibilityLabel={`Country code, ${country.name} plus ${country.dial}, change`}
          onPress={props.onPickCountry}
        />
        <FieldRow
          label="Phone number"
          kind="phone"
          placeholder="12-345 6789"
          maxLength={20}
          value={props.state.national}
          onChangeText={(text: string) =>
            props.dispatch({ type: "typed", text })
          }
          {...(props.valid ? { onSubmit: next } : {})}
        />
      </ListGroup>
      <View style={{ height: theme.space.sm }} />
    </FirstRunPage>
  );
}
