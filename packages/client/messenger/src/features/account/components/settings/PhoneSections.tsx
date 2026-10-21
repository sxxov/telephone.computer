import type { LinkedAccounts } from "../../../connections/api";
import {
  useChatAppsView,
  useNotificationsView,
  useStorageView,
} from "../../settings-phone";
import { ChatAppsGroup } from "./ChatAppsGroup";
import { NotificationsGroup } from "./NotificationsGroup";
import { StorageGroup } from "./StorageGroup";

/** The apps linked on this phone, unlinked behind a confirmation. */
export function ChatAppsSection(props: r<{ linked: LinkedAccounts }>) {
  return <ChatAppsGroup {...useChatAppsView(props.linked)} />;
}

/** This phone's notification setting, and the chats the sources muted. */
export function NotificationsSection(props: r<{ linked: LinkedAccounts }>) {
  return <NotificationsGroup {...useNotificationsView(props.linked)} />;
}

/** The media cache of the linked apps, and the way to clear it. */
export function StorageSection(props: r<{ linked: LinkedAccounts }>) {
  return <StorageGroup {...useStorageView(props.linked)} />;
}
