# Allow the Connections form to scroll normally

Status: **Senior-reviewed conventional narrow fix implemented and Simulator-verified**. 2026-10-06, Asia/Kuala_Lumpur. Continues the owner's approved ordinary-scroll test UI and full WhatsApp flow. No API, native adapter, test-only flag, nested scroll view, gesture shim or XCTest is proposed.

## Actual obstacle and references

`messenger/App.tsx` already wraps the Connections form in one React Native `ScrollView`, with `contentContainerStyle={styles.screen}`. The same style currently sets `flex: 1`, constraining the content to the viewport instead of allowing the expanded shared-chat form to grow. On the paired iOS26.5 Simulator, Select All's registration button renders below the viewport. Both ordinary scroll-wheel and drag actions leave the same visible position; clicking its offscreen accessibility entry performs no registration. The authenticated fresh Plan054 group consequently retains zero assignment rows. This is a layout diagnosis, not a TLS or source failure.

The existing App/ChatSelection layout and the owner's prior direction to optimize this ordinary test UI are the scope references. Obtain the senior's source/reference review before the one application edit. Preserve all existing state, actions, account sessions and form markup.

Senior actual-source review confirms the bounded SafeAreaView parent and single ScrollView. [React Native0.86 ScrollView](https://reactnative.dev/docs/0.86/scrollview) defines contentContainerStyle as the child wrapper's style; [React Native0.86 flexbox](https://reactnative.dev/docs/0.86/flexbox) distinguishes filling available space from distributing remaining space with flexGrow. The one-line change is selected within the existing ordinary-scrolling scope. Its diagnosis is an inference from these semantics and the observed immobility; actual Simulator reachability is verified below.

## Exact implementation and validation

1. Change only `styles.screen` in `messenger/App.tsx`:

   ```tsx
   screen: {
     flexGrow: 1, // replaces flex: 1; keep the remaining style unchanged
     alignItems: "center",
     backgroundColor: "#ffffff",
     paddingTop: 20,
     paddingBottom: 32,
   },
   ```

   Do not add the explanatory snippet comment to application source. The parent remains the existing ordinary ScrollView. Growing fills a short form while allowing a tall form to retain its content height.

2. Run required root/mobile typecheck, lint/lint tests, formatter/diff checks. A layout-only reversible correction needs actual Simulator validation rather than a test that merely repeats this style literal.
3. Rebuild the signed local-origin Release app with the reviewed Plan054 HTTPS origin and existing native16 framework. Install in place; no uninstall/reset/relink. Preserve the matching normal-origin restoration artifact and old pending native obligation.
4. On the Simulator, scroll the expanded form normally until the registration action is visible; tap it and verify the actual two-chat assignment window. Continue the fake upload/ALL/Show/Use rehearsal, then the real memory/calendar/suggestion/edited explicit Send proof. Record layout and AI proof separately in the ledger/handoff.

If ordinary scrolling still fails after the change, inspect actual layout before selecting any further implementation. No additional gesture technology or architecture is authorized by this narrow correction.

## Implementation and Simulator evidence — 2026-10-06

Only the planned style literal changes. Required root/mobile typecheck, strict lint, lint6/192, focused application formatter and diff checks pass. The signed local-origin iOS26.5 Release build succeeds and installs in place, PID85207. The existing synthetic account sign-in and saved WhatsApp account survive replacement. Ordinary scroll-wheel navigation now visibly reaches Select All's registration button; tapping it shows both chats selected and the paid view shows two assignment rows. Scrolling back up, closing the form and returning to Chats also work. Private mode0600 screenshot `docs/scratch/plan055-scroll-register-visible.png` records reachability. No relink/reset/uninstall, gesture shim or XCTest is used. The later upload continuation/real AI flow remains separate Plan054 work.
