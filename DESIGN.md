---
name: Splitzy
description: A clear home for shared expenses, balances, and repayments.
colors:
  primary: "#176551"
  primary-hover: "#104e3d"
  soft: "#e5ece3"
  background: "#f6f5f1"
  surface: "#fdfcf9"
  foreground: "#20332f"
  muted: "#65716a"
  border: "#dce0d8"
  danger: "#9f4038"
  focus: "#237a63"
typography:
  headline:
    fontFamily: '"Manrope Variable", sans-serif'
    fontSize: "clamp(30px, 3vw, 42px)"
    fontWeight: 750
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  title:
    fontFamily: '"Manrope Variable", sans-serif'
    fontSize: "22px"
    fontWeight: 750
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  body:
    fontFamily: '"Manrope Variable", sans-serif'
    fontSize: "14px"
    lineHeight: 1.55
  label:
    fontFamily: '"Manrope Variable", sans-serif'
    fontSize: "12px"
    fontWeight: 600
rounded:
  badge: "4px"
  field: "7px"
  control: "8px"
  navigation: "9px"
  panel: "12px"
  dialog: "15px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  xxl: "32px"
  xxxl: "40px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#fff"
    rounded: "{rounded.control}"
    padding: "10px 17px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-outline:
    backgroundColor: "transparent"
    textColor: "{colors.primary}"
    rounded: "{rounded.control}"
    padding: "10px 17px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.control}"
    padding: "10px 17px"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "#fff"
    rounded: "{rounded.control}"
    padding: "10px 17px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.field}"
    padding: "10px 12px"
  navigation-active:
    backgroundColor: "{colors.soft}"
    rounded: "{rounded.navigation}"
    padding: "13px 15px"
  demo-badge:
    backgroundColor: "{colors.soft}"
    rounded: "{rounded.badge}"
    padding: "3px 7px"
  ledger-panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.panel}"
---

# Design System: Splitzy

## Overview

**Creative North Star: "The Shared Ledger"**

A friendly shared ledger for friends reviewing costs in daylight. Warm paper surfaces, dark green charcoal text and restrained teal actions make amounts and ownership easy to scan. Manrope supplies a single, quiet voice across the ledger, authentication and forms.

The implemented world is flat at rest: tonal separation and fine borders carry structure, while shadows belong to floating dialogs and notifications. Compact records sit inside generous page margins; numeric alignment gives financial information its hierarchy. This names the existing pinned direction rather than claiming a separately approved new identity.

**Key Characteristics:**
- Warm paper ground and restrained teal actions.
- Compact, aligned records with tabular financial figures.
- Soft rectangular controls, bordered panels and visible focus.

## Colors

A warm neutral ground supports a restrained green-teal primary and muted natural tones.

### Primary

- **Ledger Teal** (`primary`): actions, positive balances and selected tabs.
- **Deep Teal** (`primary-hover`): primary action hover.
- **Soft Sage** (`soft`): selected navigation, badges and supporting notices.
- **Focus Green** (`focus`): keyboard focus outline.

### Neutral

- **Warm Ground** (`background`): page canvas.
- **Paper Surface** (`surface`): sidebar, panels, fields and dialogs.
- **Green Charcoal** (`foreground`): principal text and notification ground.
- **Quiet Olive Grey** (`muted`): secondary descriptions, metadata and labels.
- **Paper Edge** (`border`): panel boundaries and separators.

### Semantic

- **Brick Red** (`danger`): negative amounts, destructive actions and field errors. This is a semantic state, not a second brand accent.

**The Quiet Ground Rule.** Use the warm ground and near-paper surface to separate regions before adding decoration.

## Typography

**Body and heading font:** self-hosted Manrope Variable, with sans-serif fallback, loaded by the root layout. Hierarchy relies on size, weight and alignment rather than a second display family.

### Hierarchy

- **Headline:** group titles use the frontmatter headline role; mobile group titles become 34px. Authentication titles use 35px.
- **Title:** panel titles use 20–22px; dialogs use 24px with 1.25 line height.
- **Body:** the body role establishes reading text; supporting interface copy often steps down to 11–13px.
- **Label:** field labels use the label role. Table headings and compact record metadata use 10–12px.
- **Financial totals:** summary values use `clamp(23px, 2.5vw, 32px)`, weight 750 and tabular figures; ledger amounts use 13px and weight 750.
- **Authentication story:** the desktop companion panel uses `clamp(35px, 4vw, 60px)`, weight 600 and 1.13 line height. It is a surface-specific display treatment.

**The Aligned Amounts Rule.** Use tabular numerals for financial totals and right-align ledger amounts.

## Layout

The spacing scale in frontmatter is a recurring vocabulary, not a strict grid: source also uses contextual gaps and padding. The desktop shell has a fixed 226px sidebar, 77px top bar and a main content maximum width of 1610px. Default page side padding is 38px. The group surface combines a wide ledger with a 292px settlement column and 20px gap. These are the current ledger composition, not a requirement that every future surface use a sidebar-and-table arrangement.

At widths of at least 1600px, the settlement column grows to 325px and rows gain vertical space. At 1250px and below, it narrows to 260px, the gap becomes 16px and page side padding becomes 28px. At 1100px and below, settlement content follows the ledger. This corrects the provisional 1150px breakpoint in the earlier draft to match the stylesheet.

At 760px and below, navigation becomes a dismissible 252px drawer, the workspace loses its sidebar offset, the top bar becomes 65px and page sides use 20px. Low-priority ledger columns drop away. Authentication becomes one column and hides its story panel. At 360px and below, gutters reduce to 13px and secondary row decoration is removed. Dialogs scroll internally; their maximum height follows the dynamic viewport.

## Elevation & Depth

Tonal layering and fine borders define the ordinary interface. Floating layers alone use soft shadows: dialog (`0 22px 90px #0c241b2b`) and notification (`0 9px 30px #20332f20`). The dialog overlay uses a translucent dark green ground. The authentication story adds a subtly rotated paper receipt, a local illustration rather than a universal card treatment.

**The Floating Layer Rule.** Reserve shadows for dialogs and notifications; ordinary panels use borders and tonal separation.

## Shapes

Soft rectangles define the system: panel, control, field, navigation and dialog radii are distinct frontmatter tokens. Avatars are circular. Fine one-pixel strokes supply boundaries. Inline SVG icons use coherent line work. The real fields have a 7px radius; the earlier draft's universal 8px control shorthand did not describe them accurately.

## Components

### Buttons

Compact and readable. Four implemented variants are primary, outline, ghost and destructive. Default buttons have a 42px minimum height, 13px type at weight 650 and 9px internal gap. Small buttons use 34px minimum height with 6px 10px padding. Primary hover darkens; outline and ghost hover use the soft surface. Disabled controls use 0.48 opacity and a not-allowed cursor. All interactive components share a visible two-pixel focus outline with four-pixel offset.

### Chips

The Demo data badge is a compact information label with soft sage ground, 10px type and slight tracking. Participant identity chips pair names with circular initials. They are not interchangeable with filter buttons.

### Cards / Containers

Ledger, settlement and group containers use paper surface, panel radius and a fine border, without a resting shadow. Internal padding varies with the content: settlement uses 24px 20px, while ledger toolbar and rows have their own alignment. Do not impose one card padding on every container.

### Inputs / Fields

Visible labels sit above full-width paper fields with a fine grey-green border, 43px minimum height and 13px text. Hover adjusts the stroke; focus changes it to primary alongside the visible focus outline. Errors use brick-red text and explanatory copy. Search and compact split inputs are smaller contextual variants.

### Navigation

Sidebar items use 14px type at weight 600, rounded rows and a soft selected background. Hover uses a pale neutral green. Tabs use a primary-colored bottom rule and heavier active text. Mobile drawer presentation follows Layout.

### Dialogs and split preview

Radix dialogs provide the modal structure and restore focus to the trigger or a connected fallback. Normal dialogs are at most 500px wide; wide dialogs at most 650px. The expense editor groups split parts in bordered subregions and displays per-person share previews on a pale sage ground.

Controls respond to a press in 100ms. Dashboard and group entrances fade over 180ms, while changing a ledger tab takes 140ms. Searching, refreshing and restoring chat history keep existing records still. The mobile drawer slides over 180ms. Radix dialogs enter over 180ms and exit over 100ms.

On the first authentication screen of a browser session, the two logo squares settle into position over 260ms. A confirmed expense save draws a checkmark over 260ms. The microphone ring pulses only during active capture. Reduced motion presents each final state immediately, with a static recording ring, checkmark and loading bar.

## Do's and Don'ts

### Do:
- **Do** align financial figures with tabular numerals.
- **Do** retain visible keyboard focus and labeled form fields.
- **Do** use tonal surfaces and borders for ordinary panel separation.
- **Do** disable animations and transitions when reduced motion is requested.

### Don't:
- **Don't** use floating-dialog shadows on ordinary ledger panels.
- **Don't** replace the pinned warm-neutral, teal ledger identity on a new surface.
- **Don't** treat illustrative financial data as real application state.


## Appearance

Splitzy uses cobalt actions and ink text in light and dark appearances. The appearance selector follows the device by default and stores an optional browser-local preference. Financial balances retain separate positive and negative colors.
