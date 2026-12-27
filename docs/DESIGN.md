# Lithus Liquid Glass

Build one interface language for two jobs: the Mac shows what arrived from the phone and lets you act on it; Android shows what it sends, to which Mac, and how to pause it. Both surfaces put the live device link and transfer controls first. Use glass for floating controls and navigation, not as a coating on every notification.

[Interactive reference](../design/mockups/lithus-design-showcase.html) · [Light](../design/mockups/lithus-side-by-side-light.png) · [Dark](../design/mockups/lithus-side-by-side-dark.png) · [Logo and materials](../design/mockups/lithus-brand-logo.png). The coastal backdrop is original showcase art; on Mac, let the native material sample its actual surroundings. Android uses an in-app static backing surface, not the user's wallpaper. The reference uses sample data and does not pair, transfer, or access the camera.

## Identity

| Asset | Implementation |
| --- | --- |
| [App icon, 512 × 512](../design/logo/lithus-icon.svg) | An ocean-glass tile, rounded L-shaped bridge, and floating signal capsule. Use the SVG as the composition reference. On macOS 26, rebuild the background, bridge and signal as separate layers in Icon Composer; let the system apply the mask, lighting and appearance variants. Retain the flattened icon as a fallback. |
| [Template mark, 64 × 64](../design/logo/lithus-mark.svg) | Render at 16 pt in the Mac status item: export the silhouette as a template image, with the system supplying foreground color. Use the same monochrome geometry for the Android themed launcher layer. Do not reduce the glass tile itself for a status item. |
| [Outlined wordmark, 320 × 80](../design/logo/lithus-wordmark.svg) | Use the icon and lettering together for the About view, documentation, and distribution. Keep at least one-quarter icon width of clear space. In app chrome, use the template mark and live system-type “Lithus.” |

For Android adaptive icons, split the sapphire background and transparent bridge/signal foreground. Fill the full 108 dp background without a baked-in squircle. Keep essential foreground art within the center 66 dp and let the launcher mask it. Keep the white bridge and signal legible at small sizes without depending on the edge highlight.

In production use the forwarded source icon and fallback chain from PR #10, not guessed icons based on sender name. WhatsApp, Slack, and Google Calendar in the reference use their marks from [Iconify Logos](https://icon-sets.iconify.design/logos/); Messages and Phone use PR #10's fallbacks. Northstar Bank is a fictional SMS sender, so its source is Messages.

## Shared tokens

| Role | Light | Dark |
| --- | --- | --- |
| Canvas / opaque backing | `#DCEBF0` | `#192D42` |
| Reading surface and opaque glass fallback | `#F4F9FC` | `#21364B` |
| Recessed control / OTP well | `#E2EFF4` | `#2C4358` |
| Glass tint, RGB and opacity | `#F4FAFD` at 0.68 | `#1F344A` at 0.78 |
| Top specular rim | White at 0.65 | White at 0.22 |
| Bottom of specular stroke | `#7091A6` at 0.30 | `#94B8D3` at 0.17 |
| Content divider | `#27465C` at 0.15 | `#D1EDFF` at 0.16 |
| Text / secondary text | `#14283D` / `#40586C` | `#F0F7FD` / `#C2D8E8` |
| Focus | `#176E9D` | `#92D4F3` |
| Primary action fill / ink | `#17628B` / `#FFFFFF` | `#A8DDF6` / `#152C42` |
| Connected / Decline | `#226746` / `#9B243C` | `#A0E3C2` / `#FFC0CC` |

- **Geometry:** 4 / 8 / 12 / 16 / 24 / 32 spacing in pt on Mac and dp on Android. Use 24 for the outer mock window radius, 16 for inset glass panes (8 inset), 12 for inset fields, and full capsules for standalone actions. Mac system window corners take precedence over the reference. Android launcher and hardware corners are not app layout tokens.
- **Type:** SF Pro via the native system font on Mac; Android system sans with the same scale, weights and line roles, not a redistributed SF Pro file. Start with 28/32 semibold pane titles, 16/22 semibold section titles, 14/20 body and row titles, and 12/16 metadata (pt on Mac, sp on Android). Use tabular figures for times and a 28/32 semibold OTP; do not switch to monospace. Use SF Symbols on Mac and equivalent simple vector contours on Android; preserve full-color source icons at 20–24 pt/dp.
- **Legibility:** Use regular rather than clear glass behind labels. Reserve opaque surfaces for feeds, long text, fields, and camera overlays. Test 4.5:1 for body copy, 3:1 for large type and meaningful control boundaries, across both appearances and bright/dark backdrops. For Reduce Transparency or Android's solid-surfaces fallback, use the opaque reading surface, remove filtering, and keep focus/selection outlines. Support Reduce Motion, system font scaling, and status/error text in addition to color.

## Mac: SwiftUI with AppKit where needed

Use a native window with system title bar, traffic lights and toolbar semantics. The reference shows the device bridge bar inset 8 pt horizontally; the 16 pt floating sidebar below it holds navigation, phone apps and pairing. The remaining area is an opaque reading surface. At narrow widths collapse the sidebar into a disclosure or toolbar menu; don't remove device actions. Use Command-F for search and preserve draft fields as filters change.

On macOS 26, use [SwiftUI glassEffect](https://developer.apple.com/documentation/swiftui/view/glasseffect(_:in:)) after layout and padding. Use `.glassEffect(.regular, in: .rect(cornerRadius: 16))` for the pane and `.glassEffect(.regular, in: .capsule)` for discrete badges when needed. Prefer the system glass button and toolbar styles for actionable controls; don't apply a second glass layer to them. Group adjacent custom glass actions with [GlassEffectContainer](https://developer.apple.com/documentation/swiftui/glasseffectcontainer) instead of individually layering blur passes. The renderer owns refraction, highlight and adaptation; the CSS blur and rim values are a visual reference, not overlays on native material. Use semantic colors and avoid tinting the whole toolbar to make an action primary.

For AppKit-hosted custom chrome, [NSGlassEffectView](https://developer.apple.com/documentation/appkit/nsglasseffectview) provides `contentView`, `cornerRadius`, and `tintColor`. Put the control content inside it and set `cornerRadius = 16` for the pane. Don't use background alpha on the whole view: it would also fade text and icons. Respect accessibility appearance and provide an opaque system-color fallback for Reduce Transparency and for any supported OS below macOS 26; gate the new APIs with availability checks.

| Surface | Build from the reference |
| --- | --- |
| **Device bridge** | Pixel name, explicit connected/disconnected state, recent battery if known, and Wi-Fi status. Keep File, Link, Clipboard, Pairing QR, and App windows visible or in a labeled overflow on compact width. Show last-known information as stale after disconnect. |
| **Inbox** | Native search and All / OTPs / Messages / Calls filter. Put the latest OTP and auto-copy state in one recessed capsule with a Copy button. Put inline Decline on a live call only. Report pending/success/failure for reply and decline; clear reply drafts only after successful send. |
| **Phone apps** | App windows picker with app name and source icon. Open an authorized app or the full phone mirror in separate native windows. Show availability and pairing errors when unavailable, not a silent no-op. |
| **Pairing and menu bar** | Show the real pairing QR in a native sheet with a light quiet zone, reusing the existing pairing details and manual affordance. The menu-bar template item opens a regular glass popover with device status, recent items, Copy latest OTP and Open inbox. Actions wrap or stack in a narrow popover. |

## Android: custom glass without Material

Keep Android system bars, permissions prompts, accessibility and window-inset behavior. The custom XML/ViewBinding app uses AppCompat without inheriting a Material theme or Material controls for this surface. Prefer the existing ViewBinding stack; this design does not require Compose or a new UI dependency.

1. **Drawable:** For the floating header and Mac link panel, cache a rounded rectangle `Drawable` with a 16 dp corner radius and two anti-aliased paints. Use `Color.argb(173,244,250,253)` in light and `Color.argb(199,31,52,74)` in dark for the fill. Draw a one-device-pixel stroke inset by half its width, with a top-to-bottom `LinearGradient` from the specular token to the bottom stroke token. Construct the path and shader on bounds/theme changes, not on each draw. A Compose implementation, if already available, can use the same shape and cached paints via `drawWithCache`.
2. **Backing:** Draw a single bounded, static in-app gradient behind the floating chrome. If raster art is used, decode it once at display size and reuse it until theme or size changes. Do not sample the launcher wallpaper, take recurring view captures, or add live `RenderEffect` blur, parallax, moving highlights, or animation loops. Use opaque reading surfaces for the settings and permission rows.
3. **Controls:** Pair a 20–24 dp pill-switch track and white circular thumb with a minimum 48 dp accessible touch target. Implement native checked/toggle semantics and visible on/off text; expose an accessible name. Apply the same 48 dp hit area to Scan QR and transfer pills without forcing their painted capsules to fill the target. Prefer immediate state changes or short, user-triggered feedback that respects reduced motion.
4. **Screen order:** Glass Lithus header and Connected capsule; linked Mac panel with name, connection state and last sync; Send to Mac (File, Link, Clipboard); Forward notifications; permissions with labeled native actions if missing; Pair your Mac and Scan QR; Last forwarded and Send test alert. Keep forwarding usable without opening camera or loading wallpaper. Start CameraX only in the scanner, release it at exit, and keep the QR reticle static.

### Battery acceptance

The Android goal is **less than 0.5 percentage points of battery per 24 hours attributable to Lithus**, not a claim based on the mockup. Keep forwarding event-driven; the glass UI must not add timers, wake locks, background scans, or background refresh. Change visible status when its source emits a new value; do not add polling just to animate or timestamp the chrome. Existing forwarding and icon behavior are outside this visual handoff.

Before shipping, measure on a physical Pixel and at least one other supported device. For each, compare repeated matched 24-hour screen-off runs (app disabled baseline vs. paired with forwarding on, controlled Wi-Fi, known notification workload, identical power settings); review charge-counter delta where available and attribute CPU, wakeups, and network activity with Batterystats. Separately profile foreground screen-on drawing and a scan/transfer session. Record device, OS, workload, charge delta, and variability, and don't treat a rounded battery percentage or an emulator as proof of the target.

## Flow checks before either app ships

Use existing transfer and pairing protocol flows; the reference's demo messages are not production copy or transport behavior. Preview file/link/clipboard before dispatch, accept only HTTP(S) for link sharing, preserve draft and picker state after a recoverable error, and distinguish in-progress, success, failure, and disconnected. Verify no unrequested OTP is exposed in the menu bar, permission denial remains recoverable, and both platforms stay legible in light, dark, reduced transparency, keyboard/switch navigation and larger text.
