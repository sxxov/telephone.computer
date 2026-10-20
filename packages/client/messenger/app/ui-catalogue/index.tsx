import { Redirect } from "expo-router";
import { CatalogueIndexScreen } from "@/ui/catalogue/CatalogueIndexScreen";

// A developer's index of the UI kit's pages: reachable by its link in
// development builds, a redirect in release builds.
export default function UiCatalogue() {
  return __DEV__ ? <CatalogueIndexScreen /> : <Redirect href="/chats" />;
}
