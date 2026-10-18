import {
  Icon as ComposeIcon,
  LazyColumn,
  ListItem,
  ModalBottomSheet,
  OutlinedTextField,
  Row,
  Text as ComposeText,
  useNativeState,
} from "@expo/ui/jetpack-compose";
import {
  clickable,
  fillMaxWidth,
  padding,
  semantics,
} from "@expo/ui/jetpack-compose/modifiers";
import { useState } from "react";
import { ICON_SIZE } from "../../../ui/components/Icon";
import { fieldColors } from "../../../ui/form/fieldColors";
import { useNativeSymbol } from "../../../ui/symbols";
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
 * The searchable list of countries, in Material 3's modal bottom sheet with
 * its drag handle: a search field over the countries as list items (the flag,
 * the name, the calling code, and a check on the one picked). Picking one, or
 * swiping the sheet away, closes it.
 */
function CountrySheet(
  props: r<{
    selected: Country;
    onPick: (country: Country) => void;
    onClose: () => void;
  }>,
) {
  const { tokens, space } = useTheme();
  const search = useNativeSymbol("search", ICON_SIZE, "mutedForeground");
  const check = useNativeSymbol("check", ICON_SIZE, "primary");
  const [query, setQuery] = useState("");
  const typed = useNativeState("");
  return (
    <ModalBottomSheet onDismissRequest={props.onClose} skipPartiallyExpanded>
      <OutlinedTextField
        value={typed}
        onValueChange={setQuery}
        singleLine
        colors={fieldColors(tokens)}
        modifiers={[fillMaxWidth(), padding(space.lg, 0, space.lg, space.sm)]}
      >
        <OutlinedTextField.Label>
          <ComposeText>Search countries</ComposeText>
        </OutlinedTextField.Label>
        <OutlinedTextField.LeadingIcon>
          {search.android !== null && (
            <ComposeIcon source={search.android} size={ICON_SIZE} />
          )}
        </OutlinedTextField.LeadingIcon>
      </OutlinedTextField>
      <LazyColumn modifiers={[fillMaxWidth()]}>
        {searchCountries(query).map((country: r<Country>) => (
          <ListItem
            key={country.region}
            colors={{
              containerColor: "transparent",
              trailingContentColor: tokens.mutedForeground,
            }}
            modifiers={[
              clickable(() => props.onPick(country)),
              semantics({ contentDescription: optionText(country) }),
            ]}
          >
            <ListItem.LeadingContent>
              <ComposeText>{flagOf(country)}</ComposeText>
            </ListItem.LeadingContent>
            <ListItem.HeadlineContent>
              <ComposeText>{country.name}</ComposeText>
            </ListItem.HeadlineContent>
            <ListItem.TrailingContent>
              {country.region === props.selected.region &&
              check.android !== null ? (
                <ComposeIcon source={check.android} size={ICON_SIZE} />
              ) : (
                <ComposeText>{dialText(country)}</ComposeText>
              )}
            </ListItem.TrailingContent>
          </ListItem>
        ))}
      </LazyColumn>
    </ModalBottomSheet>
  );
}

/**
 * Android's joined number field: one Material 3 outlined text field labelled
 * "Phone number", whose leading content is the calling code, its flag and the
 * dropdown arrow ([+60 🇲🇾 ˅] then the number, C137). Tapping the code opens
 * the searchable country sheet. The field is a row of the native form's list,
 * so it takes the form's host and Material scheme.
 */
export function AndroidPhoneField(props: r<PhoneNumberFieldProps>) {
  const { tokens, space } = useTheme();
  const arrow = useNativeSymbol("down", ICON_SIZE, "mutedForeground");
  const [open, setOpen] = useState(false);
  const { text, report } = useFieldText(props.national, props.onTyped);
  return (
    <>
      <OutlinedTextField
        value={text}
        onValueChange={report}
        singleLine
        keyboardOptions={{ keyboardType: "phone", imeAction: "done" }}
        {...(props.onSubmit === undefined
          ? {}
          : { keyboardActions: { onDone: props.onSubmit } })}
        colors={fieldColors(tokens)}
        modifiers={[fillMaxWidth(), semantics({ contentType: "tel-national" })]}
      >
        <OutlinedTextField.Label>
          <ComposeText>Phone number</ComposeText>
        </OutlinedTextField.Label>
        <OutlinedTextField.Placeholder>
          <ComposeText>{NUMBER_PLACEHOLDER}</ComposeText>
        </OutlinedTextField.Placeholder>
        <OutlinedTextField.LeadingIcon>
          <Row
            verticalAlignment="center"
            horizontalArrangement={{ spacedBy: space.xs }}
            modifiers={[
              clickable(() => setOpen(true)),
              semantics({
                contentDescription: `Country code, ${optionText(props.country)}`,
              }),
              padding(space.md, space.sm, space.xs, space.sm),
            ]}
          >
            <ComposeText>{dialText(props.country)}</ComposeText>
            <ComposeText>{flagOf(props.country)}</ComposeText>
            {arrow.android !== null && (
              <ComposeIcon source={arrow.android} size={ICON_SIZE} />
            )}
          </Row>
        </OutlinedTextField.LeadingIcon>
      </OutlinedTextField>
      {open && (
        <CountrySheet
          selected={props.country}
          onPick={(country: r<Country>) => {
            setOpen(false);
            props.onCountry(country);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
