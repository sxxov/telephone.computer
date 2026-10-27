import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { CataloguePageScreen } from "@/ui/catalogue/CataloguePageScreen";
import { pageFor } from "@/ui/catalogue/registry";

/**
 * The bar's title is the page's own name (AD0-118), set before the page so a
 * page drawn as a whole screen, whose template sets its bar, still wins.
 */
function PageTitle() {
  const params = useLocalSearchParams<{ component?: string }>();
  const page = pageFor(params.component ?? "");
  return page === undefined ? null : (
    <Stack.Screen options={{ title: page.title }} />
  );
}

// One kit component's page, `telephone-computer://ui-catalogue/<component>`:
// every variant and state, in development builds; a redirect in release builds.
export default function UiCatalogueComponent() {
  return __DEV__ ? (
    <>
      <PageTitle />
      <CataloguePageScreen />
    </>
  ) : (
    <Redirect href="/chats" />
  );
}
