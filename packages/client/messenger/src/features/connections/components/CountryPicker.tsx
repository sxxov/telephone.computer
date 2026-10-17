import { Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { useTheme } from "../../../ui/theme/useTheme";
import { COUNTRIES, optionText, type Country } from "../countries";
import { CountryDropdown } from "./CountryDropdown";

type CountryPickerProps = {
  selected: Country;
  onSelect: (country: Country) => void;
};

/** Countries are keyed by region: two share a calling code (Canada and the United States). */
function countryOf(region: string | null): Country | undefined {
  return COUNTRIES.find((country: r<Country>) => country.region === region);
}

/** iOS: the system's picker as a menu, which opens from the row's own value. */
function IosCountryPicker(props: r<CountryPickerProps>) {
  return (
    <Picker
      label="Country code"
      selection={props.selected.region}
      onSelectionChange={(region: string) => {
        const country = countryOf(region);
        if (country !== undefined) props.onSelect(country);
      }}
      modifiers={[pickerStyle("menu")]}
    >
      {COUNTRIES.map((country: r<Country>) => (
        <SwiftText key={country.region} modifiers={[tag(country.region)]}>
          {optionText(country)}
        </SwiftText>
      ))}
    </Picker>
  );
}

/**
 * The country code of the number being typed, chosen from the platform's own
 * picker (C132): the system's menu picker on iOS, Material 3's exposed
 * dropdown menu on Android. It is a row of the number's native form, so it
 * takes the row's height and the form's own host.
 */
export function CountryPicker(props: r<CountryPickerProps>) {
  return useTheme().platform === "android" ? (
    <CountryDropdown {...props} />
  ) : (
    <IosCountryPicker {...props} />
  );
}
