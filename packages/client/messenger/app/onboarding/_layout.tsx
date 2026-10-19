import { Stack } from "expo-router";
import { useBar } from "../../src/ui/shell/ShellStack";
import { useTheme } from "../../src/ui/theme/useTheme";

/**
 * Each page's title as its route declares it: the bar's first frame, before
 * the page sets its own (a page whose title follows its state, such as a
 * pager or an import that finishes, replaces it).
 */
const TITLES: Record<string, string> = {
  index: "All Your Chats",
  "how-it-works": "One Inbox",
  "about-you": "About You",
  "link-apps": "Link Your Chat Apps",
  whatsapp: "Link WhatsApp",
  instagram: "Link Instagram",
  messenger: "Link Messenger",
  importing: "Importing Chats",
  notifications: "Get a Nudge",
  "first-space": "First Space",
  done: "You're All Set",
};

// The first run uses the platform's own bar on every page (C132): the system's
// back button, a large title on iOS and the top app bar on Android, Skip as a
// bar button. The route says what is the same every time (the title, which is
// also the bar's first frame; the large title; the page colour, so a push or
// pop never shows a white edge) and the page sets what depends on its state
// (FirstRunPage: a title that changes with the page, Skip, a back through its
// own stages). The welcome has no bar at all (C137): only the logo and the
// sign-in buttons.
const BARLESS: ReadonlySet<string> = new Set(["index"]);

export default function OnboardingLayout() {
  const theme = useTheme();
  const bar = useBar();
  return (
    <Stack
      screenOptions={{
        ...bar.largeTitle,
        contentStyle: { backgroundColor: theme.tokens.background },
        headerBackButtonMenuEnabled: true,
        // iOS's status bar follows the appearance by itself (ShellStack).
        ...(theme.platform === "ios"
          ? {}
          : { statusBarStyle: theme.scheme === "dark" ? "light" : "dark" }),
        headerTitleStyle: { color: theme.tokens.foreground },
        headerLargeTitleStyle: { color: theme.tokens.foreground },
        // iOS draws its own bar material and tint; the top app bar is the page
        // colour and flat, with no shadow line (ui.md 1.10), as in the shell.
        // Its row holds only Back and Skip: the page draws its title large
        // under it, as M3's large top app bar does (FirstRunPage). The title
        // stays the screen's name for the system and the back menu.
        ...(theme.platform === "ios"
          ? {}
          : {
              headerTintColor: theme.tokens.foreground,
              headerStyle: { backgroundColor: theme.tokens.background },
              headerShadowVisible: false,
              headerTitle: "",
            }),
      }}
    >
      {Object.entries(TITLES).map(
        ([name, title]: readonly [string, string]) => (
          <Stack.Screen
            key={name}
            name={name}
            options={
              BARLESS.has(name) ? { title, headerShown: false } : { title }
            }
          />
        ),
      )}
    </Stack>
  );
}
