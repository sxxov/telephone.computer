import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useFirstSpaceNotice } from "../../auth/api";
import { useSpaceGift } from "../../sync/api";
import { GiftView } from "../components/flow/GiftView";
import { showsNotice } from "../gift";
import { useAnnounceGift } from "../hooks/useAnnounceGift";
import { useCountUp } from "../hooks/useCountUp";

/**
 * `groups/new/gift`: the import gift of the Space just made (C134). In the first run it carries the owner's
 * notice, and Got it marks the notice seen; either button ends the flow at Chats, and when the Space made
 * invitations or a link (`share`) the Space opens after Chats, where the owner sends them.
 */
export function GiftScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ groupId?: string; share?: string }>();
  const groupId = params.groupId ?? "";
  const gift = useSpaceGift(groupId);
  const credits = gift.kind === "gift" ? gift.credits : 0;
  const shown = useCountUp(credits);
  useAnnounceGift(credits, shown);
  const notice = useFirstSpaceNotice();
  // What the first run's record said when the page opened: Got it ends it, so it must not change the page.
  const [firstRun] = useState(notice.show);
  const onContinue = () => {
    if (showsNotice(firstRun, gift)) notice.acknowledge();
    router.dismissTo("/chats");
    if (params.share === "1")
      router.push({ pathname: "/groups/[id]", params: { id: groupId } });
  };
  return (
    <GiftView
      gift={gift}
      shown={shown}
      firstRun={firstRun}
      onContinue={onContinue}
    />
  );
}
