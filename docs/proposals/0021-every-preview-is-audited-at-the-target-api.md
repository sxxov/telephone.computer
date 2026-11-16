# 0021 · Every Android preview is audited too, at the API the app targets, and screens have the largest text

**Status.** Accepted, amended, 2026-11-15 (chief architect; owner told, C152). **Author.** App test engineer, V2-24.

## Problem

RFC §9.1's L3 row is every preview in light, dark and the largest text, with platform accessibility audits. Android
falls short three ways:
- Roborazzi's generated tests draw at API 33, the plugin's default, while every other JVM test here runs at the
  catalogue's `android-sdk` (36), so the host keeps two android-all jars and a snapshot draws a platform the app does
  not target. (Compose already curves text at every API: ui-unit's `Density(context)` asks `FontScaleConverterFactory`
  with no API check.)
- No audit runs. RFC §9.3 names ATF: contrast, touch targets and labels.
- The feature screens' previews use `@PreviewLightDark`, so no screen has a largest-text image. A feature cannot add
  the variant itself, since detekt's RawNumber refuses its `fontScale = 2f`, rightly.

## Proposal

- **API level.** The convention sets the generated test's Robolectric `sdk` to the catalogue's `android-sdk`. All 62
  images re-render once, for the art director. The tie's cost: a bump of `android-sdk` fails L3 until Robolectric
  ships that API, then re-records every image.
- **Screens.** designsystem gains a public `@ScreenPreviews` beside `@BoardPreviews` in `Board.kt`: the same three
  variants on a Pixel 8, our emulators' phone (412x915 dp), rather than a board's 4000 dp. Every feature screen's
  preview uses it, so the screens' 8 images become 12, each named with its device.
- **Audit.** The convention points the generated test at `PreviewTester` (`testerQualifiedClassName`), designsystem's
  test fixture: Roborazzi's snapshot, then `checkRoboAccessibility` over the same drawing, failing at ATF's Error
  level, with no suppression and no per-preview level. `roborazzi-accessibility-check` brings ATF onto unit-test
  classpaths only.
- **Recipe.** `add-snapshot-test` says how a screen differs, that a finding is fixed at its component (one ATF gets
  wrong is a proposal naming the check and node), and that iOS snapshots boards only and audits nothing until
  V2-24's iOS slice.

## Considered

- A module, `android/preview-tester`: it changes §6.2's layout for one class of about 30 lines.
- Screens under `@BoardPreviews`: 4000 dp tall, which no phone shows. ATF at LogOnly: nothing fails, so no audit.

## Not in this slice

iOS: screens' previews in three variants on the phone, and `performAccessibilityAudit()` over every board and screen.
