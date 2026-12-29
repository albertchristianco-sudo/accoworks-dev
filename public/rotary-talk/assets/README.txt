ROTARY TALK DECK
Rotary Club of Cebu, January 7, 2027. Served at /rotary-talk/ (repo folder: public/rotary-talk/).
22 slides for the 19 beats of the final script. No build step and no internet needed.

RUN IT LOCALLY
  Open index.html directly in Chrome, or serve the whole folder over HTTP.
  Keep assets/ beside index.html. All fonts, media and scripts are local.
  No network, npm install or build is needed for presenting.
  cd public/rotary-talk && python3 -m http.server 8899      then open http://localhost:8899

KEYS
  Right, Down, Page Down, Space ... next build, then next slide
  Left, Up, Page Up ............... back
  Home, End ....................... first slide, last slide
  Space or P on the Suzy slide .... play and pause (Next also starts it the first time, so a clicker works)
  N speaker notes    G all slides    F full screen    Esc close
  Screen edges and swipes also move. On slide 9 the gold divider can be dragged.
  The small dots beside the slide number show how many builds are left.
  Notes open on the same screen as the slides. Close them before you mirror to the projector.

LINKS
  #slide-8 or #8 opens slide 8 with its builds shown. #slide-8/1 opens build 1.

SLIDES AND BEATS
   1 Beat 1    2 Beat 2    3 Beat 3    4 Beat 4    5 Beat 5    6 and 7 Beat 6    8 Beat 7
   9 Beat 8   10 Beat 9   11 Beat 10  12 Beat 11  13 Beat 12  14 Beat 13  15 Beat 14
  16 Beat 15  17 Beat 15b 18 to 20 Beat 16  21 Beat 17  22 Beat 18

FILES
  index.html ........ the slides. The comment at the top explains the data attributes.
  assets/deck.css ... layout on a fixed 1920x1080 stage that scales to any window
  assets/deck.js .... navigation, the gold line, the solar graph, video controls
  assets/anime.min.js ... Anime.js 5.1.0, classic browser bundle (animate, spring, stagger)
  assets/anime-LICENSE.md ... MIT license for Anime.js
  assets/notes.js ... speaker notes, word for word from the final script. {1} marks where to press Next.
  assets/fonts/ ..... self-hosted Google Fonts (SIL Open Font License)
  assets/thumbs/ .... pictures for the G overview. After changing a slide, serve the folder and run:
                      node scripts/rotary-thumbs.mjs http://localhost:8899/

DRAWN MOCKUPS THAT CAN BECOME REAL SCREENSHOTS
  Slide 1 a photo of AC at the gym       Slide 12 the DFA appointment page
  Slide 8 the Flame & Finish website     Slide 13 the TicketNet messages
  Slide 15 the grocery text and the Landers cart     Slide 17 a real morning brief
  Save the image in assets/img/ and put an <img> inside the matching block in index.html.

PHOTO NOTES
  home-lab-rack, mac-mini and linux-server have captions burned in. Slide 20 crops them out.
  ai-slop-flyer.jpg: slide 9 leaves out its bottom row, which has a flyer with a swear word.
  father-shop.jpg: slide 5 covers the map pin with the caption panel.
