import { useRouter } from "expo-router";
import { pathAfter } from "../../auth/first-run";
import { LINK_ROUTES } from "../../connections/link-apps";
import { usePhoneImports } from "../api";
import { ImportingPage } from "../components/ImportingPage";

/** FTUE08's screen, from the phone's import progress. */
export function ImportingScreen() {
  const router = useRouter();
  const imports = usePhoneImports();
  return (
    <ImportingPage
      imports={imports}
      onContinue={() => router.push(pathAfter("importing"))}
      onLinkApp={() => router.push(LINK_ROUTES.whatsapp)}
    />
  );
}
