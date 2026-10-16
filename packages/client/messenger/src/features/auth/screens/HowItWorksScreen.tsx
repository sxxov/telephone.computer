import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { PageDots } from "../../../ui/components/PageDots";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { InboxArt, MemoryArt, PrivacyArt } from "../components/Illustrations";
import { HOW_IT_WORKS, pagerButton, pathAfter, reducePage } from "../first-run";

const ART: readonly ReactNode[] = [<InboxArt />, <MemoryArt />, <PrivacyArt />];

/**
 * FTUE02, "How It Works": three pages with a page indicator. Skip, or Continue
 * on the last page, goes on to "About You".
 */
export function HowItWorksScreen() {
  const router = useRouter();
  const [page, setPage] = useState(0);
  const content = HOW_IT_WORKS[page];
  const button = pagerButton(page);
  const goOn = () => router.push(pathAfter("how-it-works"));
  const back =
    page > 0
      ? {
          onBack: () =>
            setPage(reducePage(page, { type: "goto", page: page - 1 })),
          backLabel: "Previous page",
        }
      : router.canGoBack()
        ? { onBack: () => router.back() }
        : {};
  return (
    <FirstRunPage
      title={content?.title ?? ""}
      {...(content === undefined ? {} : { subtitle: content.subtitle })}
      illustration={ART[page]}
      {...back}
      {...(button.last ? {} : { skip: { label: "Skip", onPress: goOn } })}
      pager={
        <PageDots
          count={HOW_IT_WORKS.length}
          current={page}
          onSelect={(target: number) =>
            setPage(reducePage(page, { type: "goto", page: target }))
          }
        />
      }
      actions={{
        primary: {
          label: button.label,
          onPress: () =>
            button.last ? goOn() : setPage(reducePage(page, { type: "next" })),
        },
      }}
    />
  );
}
