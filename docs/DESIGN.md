# Lithus design system: Limestone & Basalt

The Mac is the inbox; Android controls what it forwards. Both share a warm, matte surface, crisp rows, and small, tactile controls. Limestone is the default light theme; Basalt is its dark counterpart. Use the platform's window, system bars, and permission prompts without inheriting platform styling for the rest of Lithus.

## Review the design

Open [the standalone showcase](../design/mockups/lithus-design-showcase.html) in a browser to try both themes, the two apps side by side, the logo suite, and the Mac menu bar. The controls use fictional data. Exports: [dark](../design/mockups/lithus-side-by-side-dark.png), [light](../design/mockups/lithus-side-by-side-light.png), [brand sheet](../design/mockups/lithus-brand-logo.png).

## Identity

Two stone slabs form an **L** with a keyed joint, like the phone and Mac fitting together. The joint stays open and a single vermilion dot marks the signal. Keep both slabs and their negative space intact; don't stretch the mark or add another outline.

| Asset | Use |
| --- | --- |
| [App icon](../design/logo/lithus-icon.svg) | Full-color Mac Dock / Finder icon; export at 1× and 2× from the 512-unit source. Use at 24 px or larger in UI; the brand sheet also shows a 16 px reduction. |
| [Monochrome mark](../design/logo/lithus-mark.svg) | Use the silhouette for the macOS status item at 16 pt with template rendering. For an Android adaptive icon, use bone-white slabs and a vermilion dot on a separate matte basalt layer. Scale the visible artwork inside the central 66 dp of the 108 dp adaptive canvas; let the launcher apply its own mask. Use the one-color silhouette for themed launchers. |
| [Outlined wordmark](../design/logo/lithus-wordmark.svg) | Use the full lockup at 144 px wide or larger. Render inline when the lettering needs to inherit the theme's text color. Keep at least a quarter icon-width of clear space around the visible lockup. |

Per-app notification icons are out of scope. The mockups use category glyphs, not third-party logos.

## Shared tokens

| Role | Limestone (light) | Basalt (dark) |
| --- | --- | --- |
| Canvas | `#F4F1EA` | `#181715` |
| Main surface | `#FAF8F4` | `#211F1C` |
| Sidebar / recess | `#EAE5DB` | `#141311` |
| Hairline | `#DDD7CC` | `#312E29` |
| Primary text | `#1A1917` | `#F2EFE9` |
| Secondary text | `#5C5850` | `#A39D93` |
| Muted decoration | `#8E887D` | `#706B62` |
| Vermilion | `#D94E2A` | `#E86340` |
| Connected sage | `#2D7A4F` | `#4AA370` |
| Decline crimson | `#B83227` | `#E05247` |
| Control edge | `#C5BDB0` | `#504940` |
| Primary action fill / text | `#AB3C23` / `#FFF9F5` | `#E86340` / `#1A1917` |

Use UI colors by role rather than hard-coded per-screen values. Muted is for nonessential decoration; use secondary for readable captions. Pair status color with a label or icon. Keep text at least 4.5:1 against its surface (3:1 for large text) and strengthen low-contrast outlines for controls that need a boundary to be recognizable.

**Typography.** Use Helvetica Neue where available, then a neutral system sans. Start with 28/32 bold for desktop pane titles, 14/20 bold for row titles, 14/20 regular for body, and 12/16 for metadata and dense rows. Reserve SF Mono, JetBrains Mono, or system monospace for codes and times; use tabular numerals. Write headings and buttons in sentence case.

**Geometry.** Start with 4 / 8 / 12 / 16 / 24 / 32 spacing. Divide lists and settings with 1 px / dp hairlines. Use 4–6 px / dp radii for buttons and inputs and 7 px / dp for independent panels such as the popover. Don't box every row, tint every icon, or use gradients and shadow as decoration. Compact controls still require 48 dp minimum touch targets on Android.

## Components

| Component | Behavior |
| --- | --- |
| Status | A sage dot beside the word Connected; a check and label for allowed permissions. No tinted capsule. Spell out offline or action-needed states. |
| Rows and glyphs | Keep lists on one surface. Use hairlines to divide rows and plain, monochrome category glyphs. Reserve crimson for incoming calls and declare urgency in text. |
| Toggle | Custom 39 × 22 track and 14-unit squared slider; vermilion when on, stone when off. Expose a labelled switch and show the result in text. |
| Buttons and filters | Vermilion for the primary action, fine borders for secondary actions, compact grouped filters with persistent selection. Keep visible focus and distinguish disabled controls from selected ones. |
| OTP | Recess the latest code in a stone strip with one vermilion edge. Use tabular numerals. Copy ungrouped digits, confirming only after the clipboard write succeeds. |
| Inline reply / decline | Show actions only when the source notification offers them. Retain unsent replies across filters. Give an active call a crimson **Decline** button beside the call details. Keep pending and error feedback next to that item; don't offer decline for an already missed call or a way to answer on the Mac. |
| Transfer actions | Group **File**, **Link**, and **Clipboard** in one divided section named for the destination. Use the platform file picker, a URL field for links, and a separate action for text clipboard. Show success only after sending; distinguish offline, empty clipboard, and transfer errors. Never expose clipboard contents in a toast. |
| Phone app windows | Put **App windows** under **Phone apps** on the Mac. Show setup and authorization states separately from Lithus' Wi-Fi pairing; keep the selected phone, searchable apps, **Open in window**, **Mirror phone screen**, and a closable list of open windows together. |
| Pairing QR | Keep a device-level entry point visible on the Mac. Expand the preview to a high-contrast QR with a white quiet zone and next-step guidance. Keep the pairing URI and manual details available; a sample QR in the showcase is not a credential. |

## Surface handoff

**Mac.** Use macOS window chrome and traffic lights. The stone sidebar houses phone status, filters, **Phone apps**, **Show pairing QR**, and settings. The main surface holds search, the recessed OTP, a **Send to phone** strip, and a hairline-divided inbox with contextual reply and decline. Keep the automatic clipboard setting separate from manual send. Files from Android land in Downloads, web links open in the browser, and shared text goes to the clipboard. The status item shows connection state, two recent items, quick copy, and an inbox shortcut. Keep quiet settings and test alerts reachable.

**Android.** Use these custom components, not stock Material cards, switches, buttons, or their visual defaults. Keep the platform status/navigation bars and permission flows. After the branded header, divide connected Mac status, **Send to Mac**, forwarding, permissions, pairing, and last forwarded / test alert with hairlines on a single surface. Keep the system Share → Send to Mac route for files, links and text, plus the foreground clipboard action and Quick Settings tile. Incoming links and files remain openable from notifications; notification access keeps the connection in the background. Android authorizes USB or wireless debugging for Mac mirroring and handles supported call actions through the original app. Show battery and sync only when available. The scanner uses a dark preview with a vermilion line, short instructions, and Cancel. Preserve QR, URI, and manual pairing; scan permission denial must leave the other paths available.

Mockups are design references, not changes to either shipping app. Device names, times, codes, and notifications in the showcase are fictional.
