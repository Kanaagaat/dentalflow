# DentalFlow UI system

- Product: operational healthcare SaaS dashboard.
- Tone: calm, trustworthy, plain-spoken, compact but not dense.
- Palette: warm off-white background, white surfaces, charcoal text, teal primary, amber attention, red danger.
- Typography: system sans-serif, 16px body, tabular numerals for time and money.
- Layout: 8px spacing rhythm, 248px desktop sidebar from 1024px. Below that: a top bar with the clinic name and a fixed bottom tab bar with at most five slots: the four daily sections plus «Ещё», a bottom sheet with the remaining sections, the agent mode and the logout button. Never add a sixth tab; move a section into «Ещё» instead.
- Safe areas: the page opts into `viewport-fit=cover`; anything pinned to a screen edge pads itself with `env(safe-area-inset-*)`.
- Surfaces: 14–20px radii, thin neutral borders, very subtle shadows. No decorative gradients or glass effects.
- Interaction: 44px minimum controls, visible focus ring, 150–220ms transitions, no hover-only actions.
- Accessibility: AA contrast, semantic labels, status conveyed with text/icon and color, reduced-motion support.
