# 妖精打架客户端 Apple Design audit

## Scope

This audit covers the custom Flutter client entry at `lib/features/yaojing_dajia/client_app.dart` and its client widget tests. The web/admin surfaces are intentionally out of scope. The visual thesis is a quiet conversation workspace: personality lives in avatars, names, and a restrained plum accent; navigation and settings stay neutral so messages remain primary.

## Implemented changes

- Replaced the bright seed-purple treatment with a semantic plum/gray token set. Light and dark variants are explicit and keep the app tied to `ThemeMode.system`; there is no app-specific appearance switch.
- Reduced the large intro cards into aligned section headings and supporting copy. At compact width or large text, optional trailing content moves below the heading instead of competing for horizontal space.
- Kept the existing four-section Android `NavigationBar` on compact widths. At `>=900` logical pixels, the same destinations adapt to a `NavigationRail`; the destination order and state remain unchanged.
- Raised icon-button and filled-button minimums to 48 logical pixels for Android touch comfort. Existing route pushes, API calls, payloads, draft handling, and async disposal guards remain unchanged.
- Kept grouped settings, full-page creation/edit flows, per-character voice settings, and the media URL/key behavior intact.

## Review summary

**Rating: Good within the verified scope.** The quiet conversation-first composition replaces repeated decorative banners with readable headings. The signature is the character identity and warm plum action color, not a marketing hero. The 900px breakpoint and exact plum shades are design judgments, not Apple-mandated values.

- **High, fixed:** the app previously stayed light when the system requested dark. `dark-mode.md › Best practices`: “Ensure that your app looks good in both appearance modes.” Added explicit semantic dark roles and a system-appearance regression test.
- **Medium, fixed:** large colored intro cards competed with conversations. `layout.md › Visual hierarchy`: “Order content by relative importance.” Removed the enclosing decorative card and retained the useful heading and description.
- **Medium, fixed:** navigation did not adapt to regular widths. `tab-bars.md › Best practices`: “Include tab labels to help with navigation.” Both rail and bottom bar keep the same labeled destinations; resizing is tested.
- **What works:** existing full-page configuration routes, grouped options, cancellation/error behavior, secure credential storage, and per-character voice settings were kept rather than restyled into modal forms.
- **Remaining:** physical-device accessibility, native rendering, and a complete contrast matrix for generated/disabled roles are not verified here. No critical overflow was found in tested phone sections at 1/1.5/2× text. The real-font screenshot acceptance covers the conversation list only, not every configuration page or message state.
- **Craft check:** no gradients, blur, decorative metrics, or new hero blocks; system typography is intentional for Android controls. Avatar/content identity remains the primary place for personality.

## References used

- `references/hig/accessibility.md` › Vision / Mobility: support larger text, compute contrast, use sufficiently sized controls, and offer alternatives to gestures.
- `references/hig/layout.md` › Visual hierarchy / Adaptability: order and align content, group related functions, use progressive disclosure, respect safe areas, and adapt to available space rather than device type.
- `references/hig/typography.md` › Ensuring legibility / Supporting Dynamic Type: system text styles should preserve hierarchy as text scales and layouts should survive the largest sizes.
- `references/hig/color.md` › Best practices / Inclusive color: custom colors need light/dark variants and must remain distinguishable in increased-contrast contexts.
- `references/hig/dark-mode.md` › Best practices / Dark Mode colors: respect system appearance, use semantic colors, and keep small text comfortably legible.
- `references/hig/designing-for-ios.md` › Best practices: apply platform principles without replacing Android back behavior or Flutter’s Material conventions.
- `references/cross-platform.md` › Conventions to check: Flutter translation uses `NavigationBar`, `NavigationRail`, `MediaQuery`, `SafeArea`, and semantic labels rather than iOS-only navigation APIs.
- `references/hig/tab-bars.md` › Best practices: navigation destinations navigate; they do not act. The four existing destinations remain stable and labeled.
- `references/hig/settings.md` › Best practices / General settings: keep infrequently changed general settings grouped and avoid redundant system settings.
- `references/hig/entering-data.md` › Best practices: clear labels, choices where possible, dynamic validation, and explicit required data.

## Verification

- Baseline before UI changes: `/home/ubuntu/.hermes/cache/scratch/app-baseline.log`; the pre-change feature suite completed with `All tests passed!`.
- New regression test: `test/features/yaojing_dajia/app_design_test.dart`.
- Targeted design tests: `flutter test test/features/yaojing_dajia/app_design_test.dart --reporter expanded` → 6 passed. These cover system dark appearance, 960→390 navigation adaptation, all four phone sections at text scales 1/1.5/2 with reduced-motion system flags, and light/dark phone goldens.
- Feature suite after changes: `flutter test test/features/yaojing_dajia --reporter expanded` → **127 passed** (121 existing + 6 new). Log: `/home/ubuntu/.hermes/cache/scratch/app-final-tests.log`.
- Static analysis: `flutter analyze lib/features/yaojing_dajia test/features/yaojing_dajia/app_design_test.dart` → `No issues found!`.
- Formatting: `dart format lib/features/yaojing_dajia/client_app.dart test/features/yaojing_dajia/app_design_test.dart`; `git diff --check` passed.
- Portable deterministic golden baselines: `test/features/yaojing_dajia/goldens/app-light-phone.png` and `app-dark-phone.png`. Default Flutter test fonts use Ahem (square glyphs), so these are geometry/color regression captures, not typography acceptance.
- Real-font visual verification: loaded the local WenQuanYi CJK font and bundled Material Icons into the test renderer, with no production-font change. Command:
  ```sh
  APP_VISUAL_FONT=/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc \
  APP_VISUAL_CAPTURE_DIR=/home/ubuntu/.hermes/cache/scratch/app-visual \
  /home/ubuntu/.hermes/cache/scratch/flutter-sdk/bin/flutter test \
    test/features/yaojing_dajia/app_design_test.dart --update-goldens --reporter expanded
  ```
  Screenshots (390×844, text scale 2): `/home/ubuntu/.hermes/cache/scratch/app-visual/app-light-phone.png` and `/home/ubuntu/.hermes/cache/scratch/app-visual/app-dark-phone.png`. Both were inspected by the vision tool: Chinese text and icons are legible, bottom navigation is correctly present, no visible overlap/clipping, supporting copy wraps, and the single-line preview uses intentional ellipsis. These are real Flutter renders of controlled fixture data, not a native device screenshot.
- Linux desktop `flutter run` was attempted but blocked by missing CMake. No installed app, APK, or release artifact was produced; native font/rendering, screen-reader, keyboard traversal, and safe-inset hardware checks remain release-device work.

## Contrast note

Computed WCAG relative luminance ratios for the primary text roles are: `#60565D` on `#FAF8F9` = **6.65:1**; `#261F23` on `#FAF8F9` = **15.25:1**; `#CDC2C9` on `#141416` = **10.65:1**; `#F2EDF1` on `#141416` = **15.91:1**; plum `#70465D` on the light surface = **7.29:1**; dark plum `#E4B9CD` on the dark surface = **10.62:1**. These exceed the 4.5:1 small-text target for the tested base roles. Disabled-state compositing and all generated color roles still need a device accessibility pass.
