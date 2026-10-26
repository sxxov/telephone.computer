import { useRouter } from "expo-router";
import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { JOBS } from "../jobs";
import { ListSection } from "../lists/ListSection";
import { Row } from "../lists/Row";
import { useTheme } from "../theme/useTheme";
import { CATALOGUE_FOLDERS } from "./registry";
import type { CatalogueFolder, CataloguePage } from "./types";

/** The job each UI library component owns (`jobs.ts`), by the component's name. */
const JOB_OF: ReadonlyMap<string, string> = new Map(
  Object.values(JOBS).flatMap((jobs) =>
    jobs.map((job) => [job.owner, job.job] as const),
  ),
);

/** A page's subtitle: the job its first component owns, if it owns one, and its route. */
function subtitleOf(page: r<CataloguePage>): string {
  const job = JOB_OF.get(page.covers[0] ?? "");
  return job === undefined ? page.slug : `${job} · ${page.slug}`;
}

/**
 * The index of the catalogue: every kit component's page, grouped by kit
 * folder, with the job each library component owns. A page is a route (`telephone-computer://ui-catalogue/<slug>`), so a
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
        paddingBottom: theme.spacing[8] + insets.bottom,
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
    <ListSection title={`src/ui/${folder} · ${String(pages.length)} pages`}>
      {pages.map((page: r<CataloguePage>) => (
        <Row
          key={page.slug}
          density="setting"
          title={page.title}
          subtitle={subtitleOf(page)}
          trailing={{ kind: "chevron" }}
          onPress={() => props.onOpen(page)}
        />
      ))}
    </ListSection>
  );
}
