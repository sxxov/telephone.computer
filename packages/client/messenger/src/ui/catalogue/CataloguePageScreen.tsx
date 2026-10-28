import { Stack, useLocalSearchParams } from "expo-router";
import { Text } from "../primitives/Text";
import { useBar } from "../shell/ShellStack";
import { PageScroll } from "./Demo";
import { pageFor } from "./registry";

/**
 * One catalogue page as its route draws it (`ui-catalogue/<component>`): the
 * page's own content in the frame it asks for, under the bar with its title.
 * `?y=` starts a scroll page that far down, for a capture of its second part;
 * a page reads any other query it has (`?open=sheet`) itself.
 */
export function CataloguePageScreen() {
  const params = useLocalSearchParams<{ component?: string; y?: string }>();
  const bar = useBar();
  const page = pageFor(params.component ?? "");
  if (page === undefined)
    return (
      <PageScroll>
        <Text textStyle="body">
          {`No catalogue page is called ${params.component ?? ""}.`}
        </Text>
      </PageScroll>
    );
  const frame = page.frame ?? "scroll";
  const offset = Number(params.y);
  // A screen sets its own bar; the others take the page's title under the platform's.
  if (frame === "screen") return <page.Content />;
  return (
    <>
      <Stack.Screen
        options={{
          title: page.title,
          ...(frame === "form" || frame === "grouped"
            ? bar.form
            : bar.standard),
        }}
      />
      {frame === "form" ? (
        <page.Content />
      ) : (
        <PageScroll
          offset={Number.isFinite(offset) ? offset : 0}
          grouped={frame === "grouped"}
        >
          <page.Content />
        </PageScroll>
      )}
    </>
  );
}
