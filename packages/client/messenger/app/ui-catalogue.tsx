import { Redirect } from "expo-router";
import { CatalogueScreen } from "../src/ui/catalogue/CatalogueScreen";

// A developer's page for the UI primitives: reachable by its link in
// development builds, a redirect in release builds.
export default function UiCatalogue() {
  return __DEV__ ? <CatalogueScreen /> : <Redirect href="/chats" />;
}
