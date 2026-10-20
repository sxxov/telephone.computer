import { useRouter } from "expo-router";
import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PlainRow } from "../components/PlainRow";
import { SectionHeader } from "../components/SectionHeader";
import { useTheme } from "../theme/useTheme";
import { CATALOGUE_FOLDERS } from "./registry";
import type { CatalogueFolder, CataloguePage } from "./types";

/**
 * The index of the catalogue: every kit component's page, grouped by kit
 * folder. A page is a route (`telephone-computer://ui-catalogue/<slug>`), so a
 * capture opens it by link.
 */
export function CatalogueIndexScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        paddingBottom: theme.space.xxxl + insets.bottom,
      }}
    >
      {CATALOGUE_FOLDERS.map((folder: r<CatalogueFolder>) => (
        <Folder
          key={folder.folder}
          folder={folder}
          onOpen={(page: r<CataloguePage>) =>
            router.push({
              pathname: "/ui-catalogue/[component]",
              params: { component: page.slug },
            })
          }
        />
      ))}
    </ScrollView>
  );
}

function Folder(
  props: r<{
    folder: CatalogueFolder;
    onOpen: (page: r<CataloguePage>) => void;
  }>,
) {
  const { folder, pages } = props.folder;
  return (
    <>
      <SectionHeader
        title={`src/ui/${folder} · ${String(pages.length)} pages`}
      />
      {pages.map((page: r<CataloguePage>) => (
        <PlainRow
          key={page.slug}
          title={page.title}
          subtitle={page.slug}
          chevron
          divider="app"
          onPress={() => props.onOpen(page)}
        />
      ))}
    </>
  );
}
