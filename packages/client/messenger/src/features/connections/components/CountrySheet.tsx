import { BottomSheet } from "../../../ui/components/BottomSheet";
import { Icon } from "../../../ui/components/Icon";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { COUNTRIES, type Country } from "../countries";

/** The country codes, to choose one: the list scrolls inside the sheet. */
export function CountrySheet(
  props: r<{
    visible: boolean;
    selected: Country;
    onSelect: (country: Country) => void;
    onClose: () => void;
  }>,
) {
  return (
    <BottomSheet
      visible={props.visible}
      onClose={props.onClose}
      label="Country code"
    >
      <ListGroup>
        {COUNTRIES.map((country: r<Country>) => (
          <ListRow
            key={country.region}
            title={country.name}
            value={`+${country.dial}`}
            trailing={
              country.region === props.selected.region ? (
                <Icon name="check" color="tint" label="Selected" />
              ) : undefined
            }
            onPress={() => props.onSelect(country)}
          />
        ))}
      </ListGroup>
    </BottomSheet>
  );
}
