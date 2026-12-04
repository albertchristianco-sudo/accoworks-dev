# Rotary talk deck

`/rotary-talk/` is an unlisted (`noindex, nofollow`) slide deck for Ac's talk "Less Busywork, More Business: Practical AI for Owners" at the Rotary Club of Cebu. It is plain static files in `public/rotary-talk/` (`index.html`, `assets/deck.js`, `assets/deck.css`, `assets/img/`, the Suzy clip and posters), copied to `dist/` as is. `public/_headers` adds `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer` for it in production. It uses neither site layout and nothing on the site links to it. It has 26 full-screen slides, one shown at a time, a bottom control bar with a `N / 26` counter, and a progress bar along the top. Its only font is the site's self-hosted Schibsted Grotesk, so it makes no third-party requests.

## Sub-features

- `talk-open` shows slide 1 ("Title", dark theme). The document title is fixed: it never changes per slide. A load without a hash does not write one.
- `talk-step` moves one slide with ArrowRight/PageDown/ArrowDown/Space and ArrowLeft/PageUp/ArrowUp/Shift+Space, the bar buttons `#btn-next` "Next slide" and `#btn-prev` "Previous slide", a click or tap on the left or right third of the screen (the middle third does nothing), or a touch swipe (never mouse). Home/End jump to slides 1/26. There is no debounce. Keys with Alt, Ctrl or Meta are ignored.
- `talk-hash` writes `#N` on every step as a new history entry, so browser Back walks the slides. Opening `#N` starts on that slide, clamped to 1-26 (`#99` opens 26 and rewrites the hash to `#26`).
- `talk-help` opens the keyboard help dialog (`#help`, `role=dialog`) with `?`, `h` or `#btn-help` "Keyboard help". Focus goes to `#btn-help-close`, deck keys are swallowed while it is open, and Escape, `?`/`h`, Close or a backdrop click closes it.
- `talk-video` is slide 15 "Suzy on video". The clip's source is attached only when that slide is shown: `assets/suzy-clip.mp4` (16:9) on wide screens, `assets/suzy-clip-9x16.mp4` on portrait screens at 3:4 or narrower. Space plays or pauses the clip there instead of moving. If the file fails, `.video-missing` shows "The Suzy clip failed to load." Leaving the slide pauses it.
- `talk-mail` is slide 23 "The morning brief": a sample email card (`.mail`) where ArrowUp/ArrowDown scroll the card instead of moving the deck.
- `talk-fullscreen` toggles fullscreen with F or `#btn-fs` "Fullscreen" (hidden when the browser has no fullscreen API).

## How to get to it (user POV)

- Open the URL directly (it is shared by hand). There is no link from the site.

## Driving it with control-app

Preconditions:

- Baseline preconditions from the README hold.
- `control-app routes` lists `/rotary-talk/` with `noindex: true`.

- **Open the deck.** Run `control-app drive rotary-talk`. Step `open-deck` checks robots `noindex, nofollow`, 26 slides with 25 of them `inert`, slide 1 "Title" active, counter `1 / 26` and no hash. `rotary-talk-title-desktop.png` shows it.
- **Keys.** Step `keys` presses ArrowRight (`2 / 26`, hash `#2`), End (`26 / 26`, "Flame & Finish", bar 100%) and Home (`1 / 26`).
- **Buttons.** Step `buttons` clicks "Next slide" twice and "Previous slide" once. Expects `2 / 26` "A shop, not a computer".
- **Help.** Step `help` presses `?` (dialog open, focus on Close), ArrowRight (counter unchanged) and Escape (dialog closed).
- **Video.** Step `video` loads `#15` fresh, waits for the clip's metadata, checks the 16:9 source on desktop or the 9:16 source on mobile and a hidden `.video-missing`, then presses Space and expects the clip to play with the counter still at 15. The drive pauses it afterwards. `rotary-talk-video-<viewport>.png` shows the slide.
- **History.** Step `history` presses ArrowRight (`16 / 26`), then browser Back, and expects `15 / 26` with hash `#15`.
- **Tap (mobile).** Run `control-app drive rotary-talk --viewport mobile`. The extra step `tap` loads `#2`, taps the middle third (stays on 2) and the right third (`3 / 26`).
- **Clamp.** Step `deep-link-clamp` loads `#99` and expects `26 / 26`, hash `#26`. `rotary-talk-close-<viewport>.png` shows the last slide.

## Gotchas

- Expected 404s: `assets/img/warehouse-gate.jpg` (slide 6) and `assets/img/suzy-tile-1.jpg` to `-9.jpg` (slide 13) are referenced but not in the repo yet; `assets/README.txt` lists them as photos to drop in. The deck loads images for the shown slide and its neighbours, so visiting slides 5-7 or 12-14 logs these 404s in `httpErrors` and `consoleErrors`, and the slides show their placeholders. The drive's path skips those neighbourhoods, so its `httpErrors` is `[]`. A new 404 elsewhere is a real finding.
- A `goto` that only changes the hash stays in the same document: focus and deck state carry over, and the open page's `hashchange` handler clamps `#99` and rewrites it to `#26` at once, so a plain reload afterwards loads `#26`, not `#99`. The drive goes to `about:blank` before each deep link so it is a fresh load of the exact URL, like a pasted link. Without that, Space after closing the help dialog lands on the last-clicked bar button (here "Previous slide") and moves the deck instead of playing the clip.
- Inactive slides are `hidden`, `inert` and `aria-hidden`, so role queries only find the active slide's content.
- `window.__deck` (`go`, `index`, `total`) is a test hook. Drives use the visible controls instead.
- Fullscreen is not scripted: headless Chrome has no real fullscreen. In fullscreen the bar fades after 2.5s without mouse movement.
- An embed is possible: if `data-embed-url` on `.video-box` is ever filled in, slide 15 loads a YouTube or Vimeo iframe, which the network guard will block.
