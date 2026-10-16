import { useRouter } from "expo-router";
import { useState } from "react";
import { Catalogue } from "./Catalogue";

/** The catalogue with its demo state: which tab, sheet and switch are on. */
export function CatalogueScreen() {
  const router = useRouter();
  const [tab, setTab] = useState("all");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [toggled, setToggled] = useState(false);
  return (
    <Catalogue
      tab={tab}
      onTab={setTab}
      sheetOpen={sheetOpen}
      onSheet={setSheetOpen}
      toggled={toggled}
      onToggle={setToggled}
      onBack={() => router.back()}
    />
  );
}
