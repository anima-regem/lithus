# Lithus design system: Obsidian & Signal

Lithus puts Android notifications where you work. The Mac is the inbox; Android controls what it forwards. Both use the same custom components, semantic colors, and type scale. Platform chrome is the only thing that should look native by default.

## Review the design

Open [the standalone showcase](../design/mockups/lithus-design-showcase.html) in a browser to try both themes, the two apps side by side, the logo suite, and the Mac menu bar. The controls use fictional data. Exports: [dark](../design/mockups/lithus-side-by-side-dark.png), [light](../design/mockups/lithus-side-by-side-light.png), [brand sheet](../design/mockups/lithus-brand-logo.png).

## Identity

The white geometric **L** is the monolith; the cyan-to-teal arc and beacon are the signal. Do not stretch the mark or add another outline.

| Asset | Use |
| --- | --- |
| [App icon](../design/logo/lithus-icon.svg) | Full-color Mac Dock / Finder icon; export at 1× and 2× from the 512-unit source. Use at 24 px or larger in UI; the brand sheet also shows a 16 px reduction. |
| [Monochrome mark](../design/logo/lithus-mark.svg) | Use the silhouette for the macOS status item at 16 pt with template rendering. For an Android adaptive icon, use the silhouette in white on a separate obsidian background layer. Scale the visible artwork inside the central 66 dp of the 108 dp adaptive canvas; let the launcher apply its own mask. Supply a monochrome layer for themed launchers. |
| [Outlined wordmark](../design/logo/lithus-wordmark.svg) | Use the full lockup at 144 px wide or larger. Render inline when the lettering needs to inherit the theme's text color. Keep at least a quarter icon-width of clear space around the visible lockup. |

Per-app notification icons are out of scope. The mockups use category glyphs, not third-party logos.

## Shared tokens

| Role | Dark | Light |
| --- | --- | --- |
| Canvas | `#0F1117` | `#F6F7F9` |
| Secondary surface (sidebar, quiet control) | `#161922` | `#ECEEF2` |
| Elevated card | `#1C202B` | `#FFFFFF` |
| Border | `rgba(255,255,255,0.08)` | `rgba(15,23,42,0.08)` |
| Primary text | `#F8FAFC` | `#0F172A` |
| Secondary text | `#94A3B8` | `#475569` |
| Muted decoration | `#64748B` | `#94A3B8` |
| Brand accent | `#6366F1` | `#4F46E5` |
| Signal cyan | `#38BDF8` | `#0EA5E9` |
| Connected | `#10B981` | `#059669` |
| Urgent | `#F43F5E` | `#E11D48` |
| Warning | `#F59E0B` | `#D97706` |
| Interactive border | `#303849` | `#C4CDDE` |
| Action fill (white text) | `#4F46E5` | `#4F46E5` |
| Accent text | `#A5B4FC` | `#4338CA` |

Use UI colors by role rather than hard-coded per-screen values. Muted is for nonessential decoration; use secondary for readable captions. Pair status color with a label or icon. Keep text at least 4.5:1 against its surface (3:1 for large text) and strengthen low-contrast outlines for controls that need a boundary to be recognizable.

**Typography.** SF Pro where available, then Inter or system sans-serif. Use 32/36 semibold for page titles, 20/24 semibold for section titles, 14/20 regular for body, and 12/16 for captions. Typeset OTPs and timestamps in SF Mono, JetBrains Mono, or system monospace with tabular numerals. The board's editorial text is not an app token.

**Geometry.** Start with 4 / 8 / 12 / 16 / 24 / 32 spacing. Use 14 px / dp card radii and crisp 1 px / dp borders, 8–10 px / dp radii for buttons and inputs, and full radii for pills. Compact mockup controls still require a minimum 48 dp touch target on Android; expand the hit area without changing the visible shape.

## Components

| Component | Behavior |
| --- | --- |
| Status pill | A short label and dot for connection; label and check glyph for permission status. Always spell out offline or action-needed states. |
| Card / icon badge | Canvas behind bordered cards; compact, tinted badges use a neutral glyph. Preserve the same hierarchy on the wider Mac and stacked Android layouts. |
| Toggle | Custom 42 × 24 track and 16-unit knob; indigo track when on, neutral when off. Expose an accessible switch role and label, and show the resulting state in text. |
| Buttons and filters | Indigo for the primary action, quiet bordered buttons for secondary actions, full-round filters with persistent selected state. Use a visible focus ring, and distinguish disabled controls from selected ones. |
| OTP | Elevate the latest code, use tabular numerals, and make Copy one click. Copy ungrouped digits and confirm success only if the clipboard write succeeds. |
| Inline reply / decline | Show actions only when the source notification offers them. Keep reply, send feedback, and errors next to the originating item; don't offer decline for an already missed call. |

## Surface handoff

**Mac.** Use macOS window chrome and traffic lights. The custom sidebar contains the Lithus identity, phone status, All / OTPs / Messages / Calls, apps, and settings. The inbox has search, OTP quick copy, and a notification feed with contextual actions. The status item's compact popover shows connection state, two recent items, quick copy, and an inbox shortcut. Keep pairing, quiet settings, test alerts, and existing app-window behavior reachable in the production design; this board focuses on the connected inbox.

**Android.** Use the same custom components, not stock Material cards, switches, buttons, or their visual defaults. Keep the platform status/navigation bars and system permission flows. Stack the branded header, connected Mac, forwarding switch, permissions, pairing, and recent forwarding / test alert cards. Battery on the mock card refers to the phone; only display battery and sync details in production when the app has the data. The scanner uses a dark preview with a cyan reticle, short instructions, and Cancel. Preserve QR, URI, and manual pairing; scan permission denial must leave the alternative paths available.

Mockups are design references, not changes to either shipping app. Device names, times, codes, and notifications in the showcase are fictional.
