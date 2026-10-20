import { ChipBar, type ChipBarProps } from "../controls/ChipBar";
import { SearchField, type SearchFieldProps } from "../fields/SearchField";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";

export type ScreenHeaderProps = {
  title: string;
  /** `large` (the default): the large title, back as a chevron alone (§0 R-8); `inline`: a centred title in the bar. */
  display?: "large" | "inline";
  /** Search at the top, under the title (§0 R-6). */
  search?: Omit<SearchFieldProps, "placement">;
  /** Filter pills under the search (§0 R-7). */
  filters?: ChipBarProps;
};

/**
 * The one header stack: bar, large title, search, pills, then content, with
 * the header roles between them on both platforms. Stub: the title, search
 * and pills in content; UL-16 draws the native bar, large title and header
 * search.
 */
export function ScreenHeader(props: r<ScreenHeaderProps>) {
  return (
    <Stack gap="item" padding={{ horizontal: "screenMargin" }}>
      {props.display === "inline" ? null : (
        <Text textStyle="screenTitle" heading>
          {props.title}
        </Text>
      )}
      {props.search === undefined ? null : (
        <SearchField {...props.search} placement="header" />
      )}
      {props.filters === undefined ? null : <ChipBar {...props.filters} />}
    </Stack>
  );
}
