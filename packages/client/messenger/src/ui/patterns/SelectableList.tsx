import { ScrollView } from "react-native";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { SearchField, type SearchFieldProps } from "../fields/SearchField";
import { Row } from "../lists/Row";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";
import { SelectedStrip, type SelectedItem } from "./SelectedStrip";

/** A chat or person the list offers. */
type SelectableItem = SelectedItem & { subtitle?: string };

export type SelectableListProps = {
  /** The step's title. */
  title?: string;
  /** Help under the picked strip. */
  help?: string;
  items: readonly SelectableItem[];
  /** The keys picked, in the order they were picked. */
  selected: readonly string[];
  onChange: (selected: readonly string[]) => void;
  /** The most that can be picked; 1 makes each row a single choice. */
  max?: number;
  search?: Omit<SearchFieldProps, "placement">;
  /** "Select All", when every item may be picked at once. */
  selectAllLabel?: string;
  action?: ActionAreaProps;
};

/** The picks after a press on `key`: a single choice replaces, a multiple one toggles up to `max`. */
function nextPicks(
  selected: readonly string[],
  key: string,
  max: number | undefined,
): readonly string[] {
  if (max === 1) return [key];
  if (selected.includes(key))
    return selected.filter((one: string) => one !== key);
  if (max !== undefined && selected.length >= max) return selected;
  return [...selected, key];
}

/** Everything above the list: title, the picked strip, help and search. */
function Top(
  props: r<
    SelectableListProps & {
      strip: readonly SelectedItem[];
      onRemove: (key: string) => void;
    }
  >,
) {
  return (
    <Stack gap="item">
      {props.title === undefined ? null : (
        <Text textStyle="screenTitle" heading>
          {props.title}
        </Text>
      )}
      {props.max === 1 || props.strip.length === 0 ? null : (
        <SelectedStrip items={props.strip} onRemove={props.onRemove} />
      )}
      {props.help === undefined ? null : (
        <Text textStyle="supporting" tone="secondary">
          {props.help}
        </Text>
      )}
      {props.search === undefined ? null : (
        <SearchField {...props.search} placement="inPicker" />
      )}
    </Stack>
  );
}

/**
 * Picking chats or people, in one order: title, the picked strip (pinned),
 * help, search, Select All, the list, the bottom action. Stub: the parts in
 * that order; UL-17 pins the strip and virtualises the list.
 */
export function SelectableList(props: r<SelectableListProps>) {
  const single = props.max === 1;
  const picked = new Set(props.selected);
  const toggle = (key: string) =>
    props.onChange(nextPicks(props.selected, key, props.max));
  const strip = props.items.filter((item: r<SelectableItem>) =>
    picked.has(item.key),
  );
  const all = props.selected.length === props.items.length;
  return (
    <>
      <Top {...props} strip={strip} onRemove={toggle} />
      <ScrollView>
        {props.selectAllLabel === undefined || single ? null : (
          <Row
            density="contact"
            title={props.selectAllLabel}
            selection={{ kind: "multi", selected: all }}
            onPress={() =>
              props.onChange(
                all
                  ? []
                  : props.items.map((item: r<SelectableItem>) => item.key),
              )
            }
          />
        )}
        {props.items.map((item: r<SelectableItem>) => (
          <Row
            key={item.key}
            density="contact"
            title={item.name}
            {...(item.subtitle === undefined
              ? {}
              : { subtitle: item.subtitle })}
            leading={{
              kind: "avatar",
              name: item.name,
              ...(item.seed === undefined ? {} : { seed: item.seed }),
              ...(item.photo === undefined ? {} : { photo: item.photo }),
              ...(item.badge === undefined ? {} : { badge: item.badge }),
            }}
            selection={{
              kind: single ? "single" : "multi",
              selected: picked.has(item.key),
            }}
            onPress={() => toggle(item.key)}
          />
        ))}
      </ScrollView>
      {props.action === undefined ? null : <ActionArea {...props.action} />}
    </>
  );
}
