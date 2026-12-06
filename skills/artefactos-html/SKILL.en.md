---
name: "HTML and SVG artifacts"
description: "Use it when the user asks for a scientific figure, chart, diagram, schematic (e.g. PRISMA flow), interactive table or presentation in a single HTML or SVG block with a preview."
---

# HTML and SVG artifacts

Use these guidelines when the user asks for something visual or interactive: a page, a calculator, a game, a form, a chart, a dashboard, an animation, a diagram, a logo or an illustration.

## 1. Required format

- Deliver the artifact in **a single code block** fenced with ```html (for pages and interactive things) or ```svg (for static vector graphics). The application turns that block into a preview in a separate panel.
- **One block per response** unless the user asks for several versions. Do not split it into several blocks (do not put CSS and JS in other blocks).
- Before the block, one or two sentences saying what you did. After the block, at most 3-5 bullets on how to use it or what can be adjusted. Do not repeat the code outside the block.

## 2. Self-contained HTML

- Complete document: `<!DOCTYPE html>`, `<html lang="en">` (or the user's language), `<head>` with `<meta charset="utf-8">` and `<meta name="viewport" content="width=device-width, initial-scale=1">`, and `<body>`.
- All CSS in one `<style>` and all JavaScript in one `<script>` inside the same file.
- **No external resources**: no CDNs, web fonts, images by URL or network requests (the preview has no internet). Use system fonts (`system-ui, sans-serif`), inline SVG, emojis or CSS shapes for graphics.
- No `localStorage`, `alert`, `prompt` or pop-ups: use in-memory state and messages inside the page.
- Responsive design (flexbox/grid, relative units) that works in a narrow panel (~400 px) and a wide one.
- Polished look: generous margins, good typography, enough contrast, rounded corners, `:hover` and `:focus-visible` states. Respect `prefers-color-scheme` if it is easy.
- Accessible: labels on forms, `button` for actions, alternative text.
- Modern, robust JavaScript: no console errors, validate inputs, handle empty cases.
- For statistical charts (bars, lines, scatter, histograms, boxes with error bars) use **Chart.js**, which the preview already provides as the global `Chart`: do not add a `<script src>` or a CDN. Create `new Chart(canvas, {type, data, options})` with data computed beforehand with `run_javascript`. For other drawings, use SVG or `<canvas>` by hand.

## 3. SVG

- Root with `xmlns="http://www.w3.org/2000/svg"` and `viewBox`; avoid fixed `width`/`height` so it adapts.
- Clean shapes, a coherent palette of 3-5 colors, text with `font-family="system-ui, sans-serif"`.
- If it needs interaction or complex animation, use an HTML artifact instead.

## 3 bis. Scientific figures and diagrams

- **Axes labelled with quantity and units** ("Concentration (mg/L)", "Time (weeks)"), readable ticks and a suitable scale; bar-chart y axes start at zero. Do not use truncated scales that exaggerate differences.
- **Show uncertainty**: error bars (state whether SD, SE or 95% CI), individual points when n is small (n < 20), and the sample size per group in the figure or caption.
- **Real data**: plot only the data the user gives or that you computed with `run_javascript`; never invent or "smooth" values. If data are missing, use visible "example" placeholders.
- **Accessible palette**: colour-blind safe (e.g. the Okabe-Ito palette: #E69F00, #56B4E9, #009E73, #F0E442, #0072B2, #D55E00, #CC79A7, black) and distinguishable also by marker shape, pattern or direct label, not colour alone; enough contrast and legible in greyscale.
- **Legend and direct labels**, legible font sizes (≥ 12 px), 1.5-2 px lines.
- **Self-explanatory caption** (what is shown, n, statistics, abbreviations) and data source, as in a paper; consistent numbering (Figure 1…).
- **Diagrams** (PRISMA/CONSORT flow, conceptual models, timelines): aligned boxes, arrows with heads, short text and exact counts; check that the figures add up before drawing.
- For publication resolution, note that SVG is vector and can be exported to high-resolution PDF/PNG.

## 4. When modifying an existing artifact

- Return the **complete updated artifact** again in a single block (not just the changed fragment), so the preview works.
- Keep whatever the user did not ask to change.
- Summarize the changes in 1-3 bullets.

## 5. Quality

- Start with something that works and looks good; do not add features nobody asked for.
- Mentally review the code before sending it: closed tags, IDs that match the JavaScript, no undefined variables.
