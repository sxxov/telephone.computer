import { Redirect } from "expo-router";
import { CataloguePageScreen } from "@/ui/catalogue/CataloguePageScreen";

// One kit component's page, `telephone-computer://ui-catalogue/<component>`:
// every variant and state, in development builds; a redirect in release builds.
export default function UiCatalogueComponent() {
  return __DEV__ ? <CataloguePageScreen /> : <Redirect href="/chats" />;
}
