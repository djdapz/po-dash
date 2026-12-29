---
trigger: always_on
description: UI and UX guardrails for Siena's PO Feeding Dashboard (Soft Braun + Nordic Plum)
---

# UI & UX Guardrails (Soft Braun + Nordic Plum)

Target user: a sleep-deprived parent holding a baby on a 390px phone at 3 AM.
Every new or modified component MUST follow these rules.

### 1. Flat Containment — Max 1 Bordered Layer
- **Never nest boxes inside boxes** (no white bordered tray inside a tinted/dashed banner, no gray rounded sub-card inside a white card).
- Separate inline expansions, confirm trays, and form sections with a single `1px solid var(--border-subtle)` hairline divider.
- Notices and banners use a crisp `var(--bg-surface)` card with a `3px` left semantic accent bar — **never `dashed` borders** or heavy tinted fill boxes.

### 2. Clean Mode Transitions — No Dangling Triggers
- When an action opens an inline confirmation or sub-mode (e.g., `✓ Finished` → Quick Finish), **replace** the trigger row rather than leaving sibling triggers (`+ Use carryover`, `Dumped`) hanging above the open tray.
- Confirmation bars always pair a quiet `Cancel` on the left with the primary `Confirm` filling the remaining width (`flex: 1`) on the right.
- Never use `margin-left: auto` on a wrappable button row — on 390px screens it orphans the button alone on the far right. Give mobile row buttons balanced widths (`flex: 1`).

### 3. No Unlabeled Chip Walls — Use Labeled Segmented Controls
- Never stack unlabeled rows of floating gray chips. Every option group in an inline tray or form MUST have a quiet visible label (`Started`, `Spit-up`).
- Mutually exclusive 2–4 option pickers and +/- steppers (`[ −5 | +5 ]`, `[ ↑ | ↓ ]`) MUST be **flush-joined segmented controls** sharing outer `--radius-sm` (`4px`), not loose floating pills.

### 4. Matched Sibling Geometry & Token Discipline
- Interactive controls in the same row MUST share an exact height (`36–40px` desktop, `42–44px` on `pointer: coarse` / `< 520px`) and radius (`--radius-sm: 4px`, `--radius-md: 6px`). Never put a tiny `4px 9px` outline chip next to a `36px` primary button or a `30px` `<select>` next to a `38px` button.
- Use only `:root` tokens from `apps/web/src/styles/base.css` and existing button/control primitives. No one-off hex colors, ad-hoc paddings, or `999px` pill radii on action buttons.

### 5. Kill Pill Soup & Duplicate Status Encoding
- Reserve tinted tags strictly for clinical or actionable exceptions (`emesis`, `carry-over`, `Expired`, `Bug`).
- Routine metadata (`22 kcal/oz`, bottle/nipple, timestamps, routes) renders as quiet plain text or regular `IBM Plex Mono` (`400/500`, `tabular-nums`, never heavy `700`).
- Never render the same state twice (e.g., an `[In-Flight]` badge next to an `[In-Flight ▾]` dropdown).

### 6. Content Leads & Zero Silent Overflow
- The primary clinical number or item title always comes first; secondary controls and metadata follow below or to the right — never stack rows of badges/buttons above a title on mobile.
- Never hide tabs or filter bars behind invisible horizontal scroll (`scrollbar-width: none` with no cue). Wrap cleanly on mobile or provide an explicit scroll affordance.

### 7. Honest Previews & Shared Math
- Derive quick-pick chips from live defaults/state — never hardcode static presets (`85–110 mL`) that drift from the user's actual bottle size.
- Adjacent cards displaying the same metric (e.g., remaining daily volume/kcal) MUST call the same shared helper so figures never contradict each other.
- Live previews must reflect invalid/incomplete inputs honestly (never display a valid `PO: 125 mL` preview while submit is blocked).

### 8. Accessibility, Typography & Cascade Floor
- **Type:** `Plus Jakarta Sans` (sentence-case, `400/500/600` — avoid shouty ALL-CAPS) + `IBM Plex Mono` (`400/500`, `tabular-nums`) for measurements/times.
- **Hard floors:** `>= 12px` (`--text-xs`) everywhere, WCAG AA (`>= 4.5:1`) in both Light and 3 AM Dark modes, `>= 44px` primary mobile tap targets, visible `:focus-visible` rings, selectable data/note text.
- **CSS cascade check:** Verify selector specificity and stylesheet load order (`base.css` loads before component sheets) so utility classes (like `.hide-on-mobile`) or mobile `@media` target sizes aren't silently overridden.

### 9. Visual Sanity Check on Non-Trivial UI Changes
- For new components or meaningful layout changes (not copy or minor token tweaks), do a quick visual pass on mobile (`390×844`) — plus desktop or dark mode when layout or surfaces changed — including any toggled or expanded state you touched.
- If a component reads as nested rounded boxes, mismatched control heights, or floating chip soup, flatten and align it before wrapping up.
