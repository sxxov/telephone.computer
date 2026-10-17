import {
  DropdownMenuItem,
  ExposedDropdownMenu,
  ExposedDropdownMenuBox,
  Icon as ComposeIcon,
  OutlinedTextField,
  Text as ComposeText,
  useNativeState,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth, menuAnchor } from "@expo/ui/jetpack-compose/modifiers";
import { useEffect, useState } from "react";
import { ICON_SIZE } from "../../../ui/components/Icon";
import { useNativeSymbol } from "../../../ui/symbols";
import { useTheme } from "../../../ui/theme/useTheme";
import { fieldColors } from "../../groups/components/form/fieldColors";
import { COUNTRIES, optionText, type Country } from "../countries";

/**
 * Android's country code: Material 3's exposed dropdown menu, a read-only
 * outlined field with the dropdown arrow that opens the list of codes, a row
 * of the native form's list (so it has no host of its own: the form's host
 * carries the app's Material scheme, where `@expo/ui`'s ready-made picker would
 * take the wallpaper's colours).
 */
export function CountryDropdown(
  props: r<{ selected: Country; onSelect: (country: Country) => void }>,
) {
  const { tokens } = useTheme();
  const arrow = useNativeSymbol("down", ICON_SIZE, "mutedForeground");
  const [expanded, setExpanded] = useState(false);
  const shown = optionText(props.selected);
  const text = useNativeState(shown);
  // The native field keeps its own text: it shows the country chosen, whoever chose it.
  useEffect(() => {
    text.set(shown);
  }, [text, shown]);
  return (
    <ExposedDropdownMenuBox expanded={expanded} onExpandedChange={setExpanded}>
      <OutlinedTextField
        value={text}
        readOnly
        singleLine
        colors={fieldColors(tokens)}
        modifiers={[fillMaxWidth(), menuAnchor()]}
      >
        <OutlinedTextField.Label>
          <ComposeText>Country code</ComposeText>
        </OutlinedTextField.Label>
        <OutlinedTextField.TrailingIcon>
          {arrow.android !== null && (
            <ComposeIcon source={arrow.android} size={ICON_SIZE} />
          )}
        </OutlinedTextField.TrailingIcon>
      </OutlinedTextField>
      <ExposedDropdownMenu
        expanded={expanded}
        onDismissRequest={() => setExpanded(false)}
      >
        {COUNTRIES.map((country: r<Country>) => (
          <DropdownMenuItem
            key={country.region}
            onClick={() => {
              setExpanded(false);
              props.onSelect(country);
            }}
          >
            <DropdownMenuItem.Text>
              <ComposeText>{optionText(country)}</ComposeText>
            </DropdownMenuItem.Text>
          </DropdownMenuItem>
        ))}
      </ExposedDropdownMenu>
    </ExposedDropdownMenuBox>
  );
}
