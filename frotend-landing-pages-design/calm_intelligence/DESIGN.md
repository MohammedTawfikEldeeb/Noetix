---
name: Calm Intelligence
colors:
  surface: '#fcf9f4'
  surface-dim: '#dcdad5'
  surface-bright: '#fcf9f4'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f6f3ee'
  surface-container: '#f0ede8'
  surface-container-high: '#ebe8e3'
  surface-container-highest: '#e5e2dd'
  on-surface: '#1c1c19'
  on-surface-variant: '#434655'
  inverse-surface: '#31302d'
  inverse-on-surface: '#f3f0eb'
  outline: '#737686'
  outline-variant: '#c3c6d7'
  surface-tint: '#0053db'
  primary: '#004ac6'
  on-primary: '#ffffff'
  primary-container: '#2563eb'
  on-primary-container: '#eeefff'
  inverse-primary: '#b4c5ff'
  secondary: '#006c46'
  on-secondary: '#ffffff'
  secondary-container: '#93f7c1'
  on-secondary-container: '#00734b'
  tertiary: '#555650'
  on-tertiary: '#ffffff'
  tertiary-container: '#6e6e68'
  on-tertiary-container: '#f3f1e9'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#dbe1ff'
  primary-fixed-dim: '#b4c5ff'
  on-primary-fixed: '#00174b'
  on-primary-fixed-variant: '#003ea8'
  secondary-fixed: '#93f7c1'
  secondary-fixed-dim: '#77daa7'
  on-secondary-fixed: '#002112'
  on-secondary-fixed-variant: '#005234'
  tertiary-fixed: '#e4e3db'
  tertiary-fixed-dim: '#c8c7c0'
  on-tertiary-fixed: '#1b1c18'
  on-tertiary-fixed-variant: '#474742'
  background: '#fcf9f4'
  on-background: '#1c1c19'
  surface-variant: '#e5e2dd'
typography:
  display:
    fontFamily: Inter
    fontSize: 40px
    fontWeight: '600'
    lineHeight: 48px
    letterSpacing: -0.025em
  display-mobile:
    fontFamily: Inter
    fontSize: 30px
    fontWeight: '600'
    lineHeight: 36px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Inter
    fontSize: 30px
    fontWeight: '600'
    lineHeight: 38px
    letterSpacing: -0.02em
  headline-lg-mobile:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 30px
    letterSpacing: -0.015em
  headline-md:
    fontFamily: Inter
    fontSize: 22px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.02em
  headline-sm:
    fontFamily: Inter
    fontSize: 17px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: -0.01em
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 26px
    letterSpacing: -0.005em
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 22px
    letterSpacing: 0em
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 18px
    letterSpacing: 0em
  label-md:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '500'
    lineHeight: 18px
    letterSpacing: -0.005em
  label-sm:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.01em
  code:
    fontFamily: JetBrains Mono
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 20px
    letterSpacing: 0em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1rem
  gutter-desktop: 1.5rem
  margin: 1rem
  margin-tablet: 1.5rem
  margin-desktop: 2.5rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2.5rem
---

## Brand & Style

This design system embodies an uncluttered, distraction-free environment tailored for high-focus intellectual work, deep research, and synthesis. It balances the warm, analog tactile feel of an archival notebook with the surgical clarity of modern software.

### Tone & Aesthetic
- **Warm Minimalist:** A soft, natural canvas aesthetic that avoids clinical starkness through subtle, warm-tinted neutrals.
- **Editorial & Restrained:** Visual interest is created through scale, typographic rhythm, and strict spatial discipline rather than gratuitous ornament.
- **Quiet Precision:** Micro-interactions and interface elements remain almost invisible until needed, allowing primary user thoughts and knowledge graphs to take center stage.
- **Controlled Velocity:** Dynamic states and actions employ a single electric cobalt blue accent, delivering decisive visual hierarchy while maintaining overall zen-like calm.

## Colors

The color architecture emphasizes functional containment and high legibility across sustained reading sessions.

### Application Guidelines
- **Canvas (`#FAFAF8`):** Serves as the global backdrop, establishing an organic, warm paper-like ground plane.
- **Surfaces (`#FFFFFF`):** Reserved for elevated conceptual containers (cards, sidebars, popovers, documents), floating gracefully against the canvas.
- **Subtle Surface & Hover (`#F7F7F5`):** Used for table headers, inactive chip fills, sidebar navigation item hover states, and input field backgrounds.
- **Primary Accent (`#2563EB`):** Applied strictly to focal points: primary action triggers, text selection, caret cursors, focus rings, and active selection tokens. It must never coat expansive surfaces.
- **Success (`#16865A`):** A disciplined forest green used for positive validation, operational completion, and synced knowledge states.
- **Text & Neutral Contrast:** Primary typography (`#252522`) guarantees AAA contrast against both surfaces and canvas, while secondary metadata (`#73736D`) provides clear, quiet hierarchy.
- **Dividers & Borders (`#E5E5E1`):** Precision 1px rules provide delicate spatial separation without visual friction.

## Typography

Typography is the foundational building block of this design system. It uses `Inter` to deliver objective clarity, optical stability, and high performance across multiple display scales.

### Rules & Hierarchy
- **Tracking Discipline:** Larger headline styles (`display`, `headline-lg`, `headline-md`) enforce tight letter tracking (`-0.02em` to `-0.025em`) to remove glyph drift and establish an authoritative, modern presence.
- **Reading Comfort:** Body copy prioritizes generous proportional line-heights (1.55x to 1.62x) to mitigate visual fatigue across lengthy analytical reading tasks.
- **Mono Fallback:** Code blocks, mathematical expressions, and inline technical tokens use `JetBrains Mono` sized down to 13px to align with surrounding baseline heights.

## Layout & Spacing

The layout model favors a structured, centered content spine balanced by contextual lateral shelves (e.g., collapsible sidebars, metadata inspectors).

### Spatial Model
- **Grid Architecture:** Desktop workspace uses a flexible multi-panel setup consisting of a fixed 240px navigation column, an adaptive reading/editing canvas capped at `740px` (or full width for data tables), and an optional collapsible `320px` contextual pane.
- **Horizontal Margins:** Outer margin scales gracefully across breakpoints: `1rem` on mobile, `1.5rem` on tablet, and `2.5rem` on desktop.
- **Component Padding Rhythm:** Strict application of the `0.25rem` (4px) base scale. Content within cards and modules defaults to `space-md` or `space-lg`, preventing layout collisions while preserving expansive white borders.

## Elevation & Depth

Visual hierarchy does not rely on intense, drop shadows. Instead, it utilizes surface contrast, sharp architectural borders, and minimal diffused ambient elevation.

### Structural Depth
- **Level 0 (Base Canvas):** `#FAFAF8`. Unbordered, foundational document base.
- **Level 1 (Card & Inline Pane):** `#FFFFFF` paired with a crisp 1px solid border (`#E5E5E1`) and a minimal resting shadow: `0 1px 2px 0 rgba(37, 37, 34, 0.04)`.
- **Level 2 (Hover / Actionable Modules):** Subtle lift applied on hover states: `0 3px 6px -1px rgba(37, 37, 34, 0.06), 0 2px 4px -2px rgba(37, 37, 34, 0.04)`, retaining the 1px boundary.
- **Level 3 (Overlays, Flyouts & Modals):** Crisp `#FFFFFF` surface bordered by `#E5E5E1`, with soft dimensional anchoring: `0 10px 15px -3px rgba(37, 37, 34, 0.08), 0 4px 6px -4px rgba(37, 37, 34, 0.03)`.

## Shapes

The design system maintains a balanced geometry—avoiding both blunt hyper-industrial corners and hyper-playful pill forms.

### Corner Curvature
- **Standard UI Elements (`0.5rem` / 8px):** Applied to buttons, inputs, dropdown menus, chips, and interactive cards.
- **Large Containers (`1rem` / 16px):** Applied to root dialogs, contextual modal windows, and primary dashboard sections.
- **Micro UI Elements (`0.25rem` / 4px):** Checkboxes, tooltips, and inline code tags.
- **Icons & Badges:** Use consistent 1.5px stroke geometries, matching the clean curvature of outer components.

## Components

### Buttons
- **Primary:** Background `#2563EB`, text `#FFFFFF`, font weight 500, border radius `0.5rem`. Smooth hover to `#1D4ED8`. Focus outline: 2px offset with `rgba(37, 99, 235, 0.35)`.
- **Secondary / Subtle:** Background `#FFFFFF`, border 1px solid `#E5E5E1`, text `#252522`. Hover background `#F7F7F5`.
- **Ghost:** Transparent background, text `#73736D`. Hover background `#F7F7F5`, text `#252522`. Used for top-bar utilities and document toolbars.

### Input Fields & Textareas
- Height: 36px (compact) or 40px (default). Background `#FFFFFF`, border 1px solid `#E5E5E1`, border radius `0.5rem`.
- Typography: `body-md` (`#252522`), placeholder `#73736D`.
- Focus state: Border transition to `#2563EB` with an ambient glow ring (`box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12)`).

### Chips & Metadata Tags
- Height: 24px. Background `#F7F7F5`, border 1px solid `#E5E5E1`, border radius `0.5rem`.
- Typography: `label-sm` (`#73736D`).
- Active / Selected: Background `rgba(37, 99, 235, 0.08)`, border color `rgba(37, 99, 235, 0.25)`, text `#2563EB`.

### Cards & Knowledge Blocks
- Background `#FFFFFF`, 1px solid border `#E5E5E1`, border radius `0.5rem`, padding `space-md` to `space-lg`.
- Hover behavior: When interactive, shift border to `#D5D5CF` with minimal ambient elevation.

### Checkboxes & Radio Controls
- Base: 16px x 16px square (checkbox) or circle (radio), border 1.5px solid `#E5E5E1`, background `#FFFFFF`.
- Checked: Background `#2563EB`, border color `#2563EB`, white check mark icon (1.5px stroke).

### AI Companion / Synthesis Callouts
- Specialized blocks for AI insights and summaries.
- Border: 1px solid `rgba(37, 99, 235, 0.18)`.
- Background: Linear gradient or flat fill using `rgba(37, 99, 235, 0.03)` over `#FFFFFF`.
- Left accent rail: 2px solid `#2563EB`.
- Text: `body-md` typography with dedicated inline citation chips.