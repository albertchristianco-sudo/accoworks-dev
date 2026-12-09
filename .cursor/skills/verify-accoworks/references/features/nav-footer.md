# Navigation and footer

Every page has the floating nav: the `Ac, home` mark, the Main nav (Writing, Projects, About, Contact) and the Power button. At 760px and below the four links move into a Menu sheet, a `details` element that opens without JavaScript. Every page ends with a footer that has the location, a Footer nav (Writing, Projects, Power tool, GitHub) and the copyright line. A "Skip to content" link targets `#main-content`.

## Sub-features

- `nav-links` takes each Main nav link to its section.
- `nav-current` puts `aria-current="page"` on the link for the section index and `"true"` inside a section (e.g. on a post under `/field-notes/`).
- `home-mark` links the `Ac, home` mark to `/`.
- `nav-theme` flips the bar to its dark plate while a section with `data-nav="dark"` is under it.
- `footer-links` gives the Footer nav its hrefs: `/field-notes/`, `/projects/`, `/power/` and the GitHub profile.
- `skip-link` jumps to the main content.

## How to get to it (user POV)

- Look at the top of any page.
- On a phone, tap Menu.
- Scroll to the bottom of any page.
- Press Tab once on page load to reveal "Skip to content".

## Driving it with control-app

Preconditions:

- Baseline preconditions from the README hold.

- **Main nav.** Run `control-app drive nav-footer`. Starting on `/about/`, steps `nav-writing`, `nav-projects`, `nav-about` and `nav-contact` click each link by name. Each one checks the URL path and that the link now has `aria-current="page"`.
- **Home mark.** Step `home-mark` clicks `Ac, home` and expects `/` with the hero visible.
- **Footer.** Step `footer` reads the Footer nav and checks the four `[text, href]` pairs exactly. The GitHub link is read, not clicked, because external origins are blocked. `nav-footer-desktop.png` shows the footer.
- **Mobile.** Run `control-app drive nav-footer --viewport mobile`. At 390px the drive opens the Menu sheet before each click and reads `aria-current` from the Menu nav.

## Gotchas

- `Power tool` (`/power/`) has its own `/api/*` calls (outages, fyi, where). Under preview they 404, so the page shows its "could not load" state. `npm run check:pages` stubs them; do not judge that page from a plain local shot.
- The Main nav is in the DOM at every width. On phones its links are `display: none` and the same four links are in `nav[aria-label="Menu"]`.
- The drive only asserts `aria-current="page"`. To check the `"true"` case, fetch a post such as `/field-notes/the-it-guy-was-there-first/` from the preview and confirm the Writing link carries `aria-current="true"`.
- `skip-link` is not scripted yet. To check it, press Tab on load in a one-off script and confirm the link shows and points at `#main-content`.
- External links (GitHub, Instagram, LinkedIn, Facebook) are verified by href only. Clicking them is blocked by the network guard and would fail the drive.
