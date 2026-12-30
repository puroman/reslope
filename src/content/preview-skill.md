# Feed preview skill

The feed shows every artifact as a card: a 1280×800 preview, then the title. Your preview is a small poster for this one artifact. A colleague scrolling the feed should get what it is about, and whether it is the one they need, from the picture alone. If your preview could sit on top of a different artifact, it is not done.

## Illustrated covers

Use a template when a compact, recognizable object would help someone find this version again.
The library draws it locally, even without a screenshot service. The shape follows the content.
A short headline, one subject and a short footer work best. Long lines are shortened on the cover.
The full artifact title stays below it. Use only information safe for **everyone who can open this
version**, including future readers. Never put secrets, personal filters, private notes or live data
in a cover. Replace all sample values with the artifact's own content. Omit any value you cannot verify.

For a page, site or package, pass one object below as `preview` on publication or as `card` to
`reslope_set_preview` with the supplied version and revision guards. With HTTP, PUT
`{"card":{…}}` to the artifact's preview endpoint. The CLI accepts the same inner object as
`--card` on publish or preview. Reissue a cover after publishing a new version. A template
replaces the custom feed choice. Check before replacing an existing visual. Older clients,
people who turn off illustrations and raster exports still use the conventional page or root
preview. A document upload keeps its automatic cover. Use a type tag such as `type:deck`
for an older presentation or `type:research-paper` for a paper. Do not submit a custom card for it.

When changing a cover someone picked in the library, also pass its recommended version ID as
`expected_recommendation` to `reslope_set_preview` or `--expected-recommendation` to `reslope preview`.
On a conflict, reopen the artifact and check which version readers see. Omit that extra guard when
preparing a draft. To follow the current description without copying it, use `"useDescription":true`
in the card and omit `summary`. For a fixed footer, use only `summary`.

| Choose by content | Example object |
|---|---|
| No clear type | `{"template":"generic","headline":"Loose ends","summary":"Field kit"}` |
| Long read | `{"template":"document","headline":"Handbook","summary":"Studio policy"}` |
| Presentation | `{"template":"deck","headline":"Launch","facts":["Q3"],"summary":"Team briefing"}` |
| Interactive tool | `{"template":"app","headline":"Roster","facts":["North","South","West"],"summary":"Shift planner"}` |
| Dashboard | `{"template":"dashboard","headline":"Queue","series":[4,6,2,9,5],"summary":"Tickets · Mon–Fri"}` |
| Report | `{"template":"report","headline":"Retention","facts":["84%"],"summary":"March cohort"}` |
| Research paper | `{"template":"research","headline":"Field notes","summary":"Wetland survey","artwork":"wetland","colors":{"paper":"#004e43","accent":"#ffbc40"},"edition":24}` |
| Recipe | `{"template":"recipe","headline":"Citrus tart","facts":["Lemon","Butter","Sugar"]}` |
| Ordered checklist | `{"template":"todo","headline":"Weekend","facts":["Tent","Compass","Rain shell"],"done":1,"summary":"Packing list"}` |
| Single task | `{"template":"task","headline":"Book studio","facts":["10 am"],"summary":"Friday"}` |
| Color study | `{"template":"palette","headline":"Pigments","summary":"Studio swatches"}` |
| Map | `{"template":"map","headline":"Routes","summary":"Station guide"}` |

Only `template` is required. Use `headline` (1–90 characters, defaults to title) and
`summary` (1–220) for plain text. Each fact is 1–48 characters. App, recipe and todo take
1–4 facts. Recipe ingredients fill the footer. For todo, order completed items first and set
`done` to their count. Task, report and deck take one fact. A dashboard takes 2–48 nonnegative
`series` values up to 10¹², in order, with one unit. Bars start at zero. Name the measure and
period in the footer. Other artwork, including maps and palettes, is illustrative. For an exact
route, swatches, negative values or a custom visual, use the static preview workflow below.
Do not combine a template with image, top-level accent, kind, HTML or PNG.

### Give each artifact its own illustration

In the web library, open the artifact menu and choose **Edit cover**. Choose **Artwork** to
see pictures in your colors. **Redraw** varies the composition, and **New colors** changes
the palette while preserving the drawing. To use an agent's original design, choose **Paste
a cover from an agent**, paste the inner card object, then preview it before saving. These
options are for the current version of a page or app you can rename, with illustrations enabled.

Keep the shape that identifies its format. Choose a subject that identifies **this artifact**.
For a study of a marsh, show the heron in the reeds. A study of an orbit can use a ringed planet.
Use two colors from the work where possible. Do not reuse a sample illustration across a collection.

- Omit `colors` for an automatic palette, or set both `colors.paper` and `colors.accent` to
  different six-digit hex colors (#RRGGBB). Choose a clearly visible accent. Lettering adapts to the paper.
- Omit `artwork` for a drawing based on the title and short description, or choose
  `wetland`, `blossom`, `reef`, `astronomy`, `mountain`, `city`, `sailing`, `sound`,
  `circuit`, `books`, `transit`, `navigation`, `writing`, `team`, `calendar`, `code`,
  `finance`, `camera`, `coffee` or `abstract`. Use explicit subjects for other languages.
- Omit `edition` for a stable composition and palette per artifact. To repeat a particular
  drawing exactly, keep the subject, colors and integer `edition` (0–65535). Try another
  edition to change the composition. Editing colors alone preserves the drawing.
  For `wetland`, editions 0–7 show a heron, dragonfly, water lily, frog, reeds, duck,
  fish and turtle. Add eight to keep the subject with new details. For other subjects,
  try adjacent editions to compare two different scenes.
- Choose either an illustration or the graphic built from `series` or `facts`.
  Recipe ingredients go in the footer, so they can accompany an illustration.

For a subject outside that set, draw an original picture. For instance, this is a camera
for a photography log. Replace the shapes to match the work. Fill the middle of a 240 × 120
canvas with one clear silhouette, a few details and some breathing room.

```json
{
  "template": "document", "headline": "Contact sheet", "summary": "Film journal",
  "colors": { "paper": "#e5c9ff", "accent": "#ff5827" },
  "artwork": [
    { "x": 68, "y": 7, "w": 49, "h": 21, "radius": 6, "fill": "ink" },
    { "x": 30, "y": 20, "w": 180, "h": 94, "radius": 15, "fill": "ink" },
    { "x": 88, "y": 29, "w": 76, "h": 76, "radius": 38, "fill": "paper" },
    { "x": 96, "y": 37, "w": 60, "h": 60, "radius": 30, "fill": "accent" },
    { "x": 110, "y": 51, "w": 32, "h": 32, "radius": 16, "fill": "ink" },
    { "x": 130, "y": 48, "w": 12, "h": 12, "radius": 6, "fill": "#ffffff" },
    { "x": 175, "y": 31, "w": 22, "h": 12, "radius": 3, "fill": "paper" }
  ]
}
```

Use 1–40 filled rectangles in paint order. Give each an integer upper-left `x` and `y`,
positive width `w` and height `h`, and a `fill` of `paper`, `ink`, `accent`, `second`
or #RRGGBB. Optional `radius` (0–60) rounds corners. A square with radius half its
width makes a circle. Optional `angle` (−180 to 180 degrees) rotates about the center.
All dimensions and angles are integers. Fit the unrotated shapes inside the canvas.
Rotated drawings scale down as a group if needed. Never include markup, URLs or files.

## Custom static previews

Work through the six steps. They take a few minutes; the result stays in the feed for months.

## 1. Find the one idea

Read the artifact, then finish this sentence in your head: "This artifact shows that ___" or "This artifact lets you ___". Pick the type that fits best:

| Type | The reader wants to know | Example |
|---|---|---|
| Verdict | Did it work? What is the answer? | "The referral bonus didn't pay off: 9 of 310 invites converted" |
| Change | How much did something move? | "Checkout got 2.3 s faster after the image change" |
| Comparison | Which one is bigger, better, cheaper? | "Support costs per ticket, by channel" |
| Choice | What are the options to pick from? | "Four onboarding variants for the welcome screen" |
| Plan | What happens in what order? | "Migration in five steps over Q1" |
| Inventory | How much is there, and of what kind? | "Every icon in the app, grouped by style" |
| Product | What does the screen or interaction look like? | "The new search filters on mobile" |
| Voice | What do people say, or what will we say to them? | "What users wrote in the exit survey" |
| Status | Where do the numbers stand right now? | "Error rates this week against the target" |

## 2. Choose a form

Pick a form that carries the idea by itself, ideally an object whose shape, size, count or state *is* the data. Choose from the row for your type, or invent something better. The first form that comes to mind is usually the one every other preview uses: skip it.

| Type | Forms that work |
|---|---|
| Verdict | a stamp on the document ("approved", "not yet"); a scale tipping one way; one huge answer word with the evidence as texture; a pegboard with only the converted pegs lit |
| Change | an object that shrinks or grows by the real ratio (a stack of paper, a mass, a jar filling); the same crop before and after, split down the middle; a thermometer; a dial whose needle moved |
| Comparison | price tags sized by value; a podium; a ruler with markers; two or three dials; isotype rows of units (one unit = N) |
| Choice | a fan of cards; a swatch book; a ballot; a menu; a film strip of the options |
| Plan | a path or metro line with stops; a conveyor; a staircase; a row of ticket stubs; a calendar with circled dates |
| Inventory | a specimen grid; a filing drawer; tally marks; a magnifier over a grid of units; a shelf of labeled jars |
| Product | a device frame at the decisive moment, cropped tight on the part that matters; the interaction before and after; a tap or cursor mark |
| Voice | a lock screen with the real notification; chat bubbles with the exact line; a letter or envelope; a handwritten note |
| Status | a dashboard dial; a scoreboard; a seismograph; a traffic light |

**About charts.** Use a chart only when the shape of the data is the story: the turn in a trend, a skewed distribution. Then draw one bold series, annotate the point that matters and drop the axes you don't need. A bar chart is the last resort, not the default: three labeled bars on a plain background look the same for every report in the feed.

**Reuse when it is better.** If the artifact already has a striking visual (a key screen, a hero chart, a product photo), cropping it tight can beat drawing something new. A screenshot of the whole page never does.

## 3. Inherit the artifact's identity

Take the background, accent color, typefaces, corner radius and texture from the artifact's own CSS, so the preview looks like it belongs to its parent. A brutalist report gets a brutalist poster; a calm journal gets paper. Write in the artifact's language.

## 4. Compose for a thumbnail

- The feed shows the preview at about 320×200. Design at 1280×800 and check it at a quarter size.
- The object fills at least half the frame. Scale contrast helps; letting decorative shapes bleed off the edge is fine.
- At most one hero number (120 px or more) and at most 8 other words, each at 32 px or more. Keep text 64 px from the edges, and away from lines and shapes.
- Don't repeat the title: the card prints it. No tag chips, no logos, no emoji, no stock gradients or glassy panels.
- Avoid the common traps:
  - a big number with a caption and a small chart;
  - a white rounded card in the middle of a tinted background;
  - a heading, a summary and a row of facts;
  - fake app chrome (buttons, nav bars, avatars) when the artifact isn't that app.

## 5. Stay honest

- Every number comes from the artifact, either as shown there or rounded. You may compute a ratio or a change from its numbers; keep the arithmetic right.
- Text in quotation marks is copied word for word.
- Sample shapes that are not data (a decorative grid, the 9:41 on a phone) must not look like findings.
- Never show anything the artifact itself doesn't show to the same audience.

## 6. Build and check

- One static HTML page, 1280×800, CSS and inline SVG only. No scripts, no external URLs, no web fonts beyond the artifact's own (use its font names with system fallbacks). Images from the artifact may be referenced by their relative path.
- Put `white-space:nowrap` on hero numbers and short labels. The renderer's fallback font may be wider than yours, and a number that wraps (`12–24` / `h`) reads as broken; with `nowrap` a too-wide line is reported instead.
- Root element: `<body style="margin:0;width:1280px;height:800px;overflow:hidden">`. The feed stores a still image, so skip animation.
- If you can render pages (a headless browser, a screenshot tool), look at your preview before you submit it. Check that no text is cut off, overflows its shape or touches other text. Then ask: "Would I know which artifact this is without the title?" If not, go back to step 2.
- Submit it with `reslope_set_preview` (the arguments from `previewNextStep`, plus `html`). The server renders your HTML and returns `layout.problems`: text that leaves the frame, is clipped, spills out of its shape, overlaps other text, sits under a shape, is too small for the feed, or wraps a large line onto a stray short line. If there are any, fix them and submit again with the new `expected_preview_revision`.
