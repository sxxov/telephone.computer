import { DraftStore } from "../../data/drafts";

/**
 * The draft store a conversation's composer reads until the phone's own store has opened (it opens once per process, in the
 * background): it holds no draft and writes nowhere, so the messages are drawn without waiting for it (C146). The composer is
 * idle while it stands in (`Floating` takes no touch), so nothing typed is lost to it.
 */
export const NO_DRAFTS = new DraftStore();
