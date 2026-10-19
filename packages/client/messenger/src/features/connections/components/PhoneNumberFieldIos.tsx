import { useNativeState } from "@expo/ui/jetpack-compose";
import {
  BottomSheet,
  Button,
  Divider,
  Form,
  HStack,
  Image,
  Section,
  Spacer,
  Text,
  TextField,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  font,
  foregroundStyle,
  keyboardType,
  onSubmit,
  submitLabel,
  textContentType,
  textInputAutocapitalization,
} from "@expo/ui/swift-ui/modifiers";
import { useRef, useState } from "react";
import { ICONS } from "../../../ui/icons";
import { useTheme } from "../../../ui/theme/useTheme";
import {
  dialText,
  flagOf,
  optionText,
  searchCountries,
  type Country,
} from "../countries";
import {
  NUMBER_PLACEHOLDER,
  useFieldText,
  type PhoneNumberFieldProps,
} from "./phone-field";

/**
 * The searchable list of countries in a system sheet: a search field over the
 * countries as form rows (the flag, the name, the calling code, and a check on
 * the one picked). Picking one closes it; so does the sheet's own swipe.
 */
function CountryList(
  props: r<{ selected: Country; onPick: (country: Country) => void }>,
) {
  const { tokens } = useTheme();
  const [query, setQuery] = useState("");
  const typed = useNativeState("");
  return (
    <Form>
      <Section>
        <TextField
          text={typed}
          onTextChange={setQuery}
          placeholder="Search countries"
          modifiers={[submitLabel("search")]}
        />
      </Section>
      <Section>
        {searchCountries(query).map((country: r<Country>) => (
          <Button
            key={country.region}
            onPress={() => props.onPick(country)}
            modifiers={[
              buttonStyle("plain"),
              accessibilityLabel(optionText(country)),
            ]}
          >
            <HStack spacing={12}>
              <Text>{flagOf(country)}</Text>
              <Text>{country.name}</Text>
              <Spacer />
              <Text modifiers={[foregroundStyle(tokens.mutedForeground)]}>
                {dialText(country)}
              </Text>
              {country.region === props.selected.region && (
                <Image
                  systemName={ICONS.check.ios}
                  color={tokens.primary}
                  modifiers={[font({ weight: "semibold" })]}
                />
              )}
            </HStack>
          </Button>
        ))}
      </Section>
    </Form>
  );
}

/**
 * iOS's joined number field: one row of the form holding the calling code's
 * button ([+60 🇲🇾 ˅], C137), a divider and SwiftUI's text field for the
 * number. The button opens the searchable country list in a system sheet.
 */
export function IosPhoneField(props: r<PhoneNumberFieldProps>) {
  const { tokens } = useTheme();
  // Presented, and still on screen: the list stays until the sheet has slid away.
  const [open, setOpen] = useState(false);
  const submit = useRef(props.onSubmit);
  submit.current = props.onSubmit;
  const [shown, setShown] = useState(false);
  const { text, report } = useFieldText(props.national, props.onTyped);
  const code = (
    <Button
      onPress={() => {
        setShown(true);
        setOpen(true);
      }}
      modifiers={[
        buttonStyle("borderless"),
        accessibilityLabel(`Country code, ${optionText(props.country)}`),
      ]}
    >
      <HStack spacing={4}>
        <Text modifiers={[foregroundStyle(tokens.foreground)]}>
          {dialText(props.country)}
        </Text>
        <Text>{flagOf(props.country)}</Text>
        <Image
          systemName={ICONS.down.ios}
          color={tokens.mutedForeground}
          size={12}
          modifiers={[font({ weight: "semibold" })]}
        />
      </HStack>
    </Button>
  );
  return (
    <HStack spacing={12}>
      <BottomSheet
        isPresented={open}
        onIsPresentedChange={setOpen}
        onDismiss={() => setShown(false)}
        anchor={code}
      >
        {shown && (
          <CountryList
            selected={props.country}
            onPick={(country: r<Country>) => {
              setOpen(false);
              props.onCountry(country);
            }}
          />
        )}
      </BottomSheet>
      <Divider />
      <TextField
        text={text}
        onTextChange={report}
        placeholder={NUMBER_PLACEHOLDER}
        modifiers={[
          keyboardType("phone-pad"),
          textContentType("telephoneNumber"),
          textInputAutocapitalization("never"),
          submitLabel("done"),
          accessibilityLabel("Phone number"),
          // Always there, calling the latest handler: a modifier added once the number is whole made SwiftUI
          // draw a new field, which dropped the keyboard mid-number (DR-09).
          onSubmit(() => submit.current?.()),
        ]}
      />
    </HStack>
  );
}
