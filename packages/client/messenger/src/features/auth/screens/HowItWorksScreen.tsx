import { useRouter } from "expo-router";
import { useState } from "react";
import { HowItWorksPage } from "../components/HowItWorksPage";
import { pathAfter, reducePage } from "../first-run";

/** FTUE02's screen: Skip, or Continue on the last page, goes on to "About You". */
export function HowItWorksScreen() {
  const router = useRouter();
  const [page, setPage] = useState(0);
  return (
    <HowItWorksPage
      page={page}
      onPage={(wanted: number) =>
        setPage(reducePage(page, { type: "goto", page: wanted }))
      }
      onLeave={() => router.back()}
      onDone={() => router.push(pathAfter("how-it-works"))}
    />
  );
}
