# 妖精打架管理端 Apple Design audit

> Scope: `/server/admin/**` production web admin only. This is a responsive web implementation, so Apple HIG principles are translated to CSS tokens, semantic HTML, ARIA, and browser keyboard/zoom behavior rather than native AppKit/UIKit controls. No backend or Cloudflare Access code was changed.

## Thesis and composition

The admin is a **Configure / Operate** surface, not a marketing surface: the primary job is to select a configuration object, inspect its settings, and save a change without losing a draft. Desktop keeps the existing master-detail relationship (module sidebar → object list → editor); compact widths keep the same functions but turn the two navigation columns into horizontally scrollable, labeled rows and preserve a full-page editor. The product identity is intentionally quiet: the actual brand `妖精打架`, a plum accent, semantic neutrals, and grouped settings carry the point of view.

This follows `references/hig/layout.md › Visual hierarchy` (order important content first, align related items, and group related functions) and `references/hig/layout.md › Adaptability` (keep functionality consistent while changing layout for available space). For the web translation, the relevant vocabulary is `references/cross-platform.md › Conventions to check`: CSS media queries and semantic tokens replace size classes and system colors; ARIA replaces VoiceOver labels.

## Changes applied

- **Semantic surfaces, not decoration.** Replaced the previous one-off palette with named `--canvas`, `--surface`, `--surface-raised`, `--surface-inset`, `--field`, `--ink`, `--muted`, `--line`, `--plum`, `--danger`, and `--ok` tokens. The main editor remains content-first with restrained borders and one elevation level; no blur or faux Liquid Glass was added to content.
- **Automatic appearance.** Added a `prefers-color-scheme: dark` token set and `color-scheme: light dark` metadata. Dark mode uses separate base, raised, inset, and field surfaces rather than naïve inversion. This follows `references/hig/dark-mode.md › Best practices` and `references/hig/dark-mode.md › Dark Mode colors`: respect system appearance, test both modes, and use semantic foreground/background roles.
- **Navigation with meaning.** Replaced decorative numeric prefixes with small original labeled SVG line icons while keeping visible Chinese labels and `aria-current="page"`. Desktop has a persistent sidebar; mobile retains a labeled horizontal navigation with a discoverability hint. This follows `references/hig/sidebars.md › Best practices`: keep hierarchy shallow, use familiar symbols, and allow compact treatment when space is limited.
- **Legible hierarchy.** The system font stack remains platform-appropriate for controls and Chinese text, body text is 16px, labels are 14px, helper text is 13px, and headings scale with `clamp()`. Field and button minimum heights are 44–48px. This follows `references/hig/typography.md › Ensuring legibility` and `references/hig/typography.md › Conveying hierarchy`.
- **Forms remain production forms.** No field keys, schema, payload transformation, draft map, CSRF headers, credentials, API routes, save behavior, or authentication flow was changed. The visual work keeps every form full-page, retains inline errors and the existing draft-preservation path, and avoids introducing modal editing.
- **Keyboard and resilience.** Added an always-available skip link, strong `:focus-visible` treatment, input focus rings, hover states, forced-colors fallback, reduced-motion handling, and `input[type=file]` width containment so native controls do not create horizontal overflow at 200% text zoom. These follow `references/hig/accessibility.md › Mobility`, `references/hig/accessibility.md › Speech`, and `references/hig/accessibility.md › Cognitive`.

## Token contrast (computed from rendered CSS tokens)

The browser test computes WCAG relative luminance from the actual resolved CSS colors in both appearances; these are not screenshot estimates. All tested pairs exceed 4.5:1.

| Pair | Light | Dark |
| --- | ---: | ---: |
| Primary text on canvas | 13.79:1 | 16.70:1 |
| Muted text on canvas | 6.22:1 | 10.30:1 |
| Plum accent on raised surface | 9.05:1 | 8.45:1 |
| Primary button text on plum | 9.05:1 | 8.17:1 |

The test also checks that status is expressed with text (`Access 已验证`, inline error text, save state text), not color alone, consistent with `references/hig/accessibility.md › Vision` and `references/hig/color.md › Inclusive color`.

## Verification

Run from `server/admin-test/`:

```text
node --check browser.test.mjs
npm test
```

Actual result: **7 passed, 0 failed**. The browser fixture reported `writes: 17`, `providerCalls: 1`, `pageErrors: []`, and viewports `[1440, 390]`. The provider call is the existing explicit “query provider list” exercise and is blocked by the fixture (`No paid calls allowed in browser tests`); no paid/live provider call was made.

The browser test now covers:

- existing auth, CSRF/session, payload, draft, masked-secret, voice, media, deletion, upload, error, and API behavior;
- desktop and mobile form rendering at 1440px and 390px;
- viewport top/bottom control reachability and unobscured hit testing;
- light and dark system appearance at both widths;
- actual token contrast calculation in both appearances;
- visible keyboard focus and skip-link reachability;
- reduced-motion media behavior;
- 200% root text sizing at 390px without horizontal overflow;
- no page errors and no browser localStorage use.

Screenshots produced by the real test run:

- `server/admin-test/artifacts/desktop.png`
- `server/admin-test/artifacts/mobile.png`
- `server/admin-test/artifacts/dark-1440.png`
- `server/admin-test/artifacts/dark-390.png`
- `server/admin-test/artifacts/zoom-200-390.png`
- `server/admin-test/artifacts/viewport-1440-top.png`
- `server/admin-test/artifacts/viewport-1440-bottom.png`
- `server/admin-test/artifacts/viewport-390-top.png`
- `server/admin-test/artifacts/viewport-390-bottom.png`

The rendered light desktop, light mobile, and dark mobile captures were visually inspected. The remaining browser-native file-picker typography (`Choose File / No file chosen`) is controlled by the user's browser locale; the control is width-contained and has a styled file-button surface, but the label itself cannot be safely replaced without changing upload behavior.

## Files changed

- `server/admin/app.mjs` — original labeled SVG navigation icons; no API/form logic changes.
- `server/admin/index.html` — advertise automatic light/dark support.
- `server/admin/style.css` — responsive layout, semantic light/dark tokens, form/control hierarchy, focus, reduced motion, forced colors, and zoom-safe file input styling.
- `server/admin-test/browser.test.mjs` — real browser accessibility/appearance/contrast/zoom/reduced-motion assertions and screenshot reporting.
- `docs/apple-design-web.md` — this audit.

Changes are intentionally left uncommitted. Flutter/app work and unrelated pre-existing files are outside this subtask.
