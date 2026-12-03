ROTARY TALK DECK: ASSETS
Served at https://accoworks.dev/rotary-talk/ (repo folder: public/rotary-talk/)

HOW TO ADD A PHOTO
Save the file with the exact name below into public/rotary-talk/assets/img/
It replaces its placeholder automatically. No code changes needed.
Photos fill their frame (object-fit: cover), so the center of the photo matters most.
The logo is shown whole (object-fit: contain); use a PNG with a transparent background.
Keep each photo under about 400 KB (JPEG, about 1600 px on the long side).

EXPECTED FILES (assets/img/)
father-shop.jpg ............ slide 3, old photo of the surplus shop floor
flame-finish-logo.png ...... slides 4 and 26, Flame & Finish logo
warehouse-showroom.jpg ..... slide 4, warehouse or showroom
warehouse-gate.jpg ......... slide 6, warehouse gate with the guard on duty
quarterly-count.jpg ........ slide 8, staff counting stock with a clipboard or tablet
ai-slop-flyer.jpg .......... slide 9, generic AI "slop" flyer, portrait 4:5
flame-finish-ad.jpg ........ slide 9, real Flame & Finish ad, portrait 4:5
suzy-grid.jpg .............. slide 13, ONE square screenshot of Suzy's page grid (covers all 9 tiles)
suzy-tile-1.jpg to suzy-tile-9.jpg ... slide 13, OR nine single square posts
commercial-shoot.jpg ....... slide 16, traditional shoot with models, crew and lights
home-lab-rack.jpg .......... slide 20, home lab photo. The current file is a portrait clip with black bars
                             baked in; the "ph--homelab" class crops the bars. Remove that class from the
                             figure in index.html if you replace it with an ordinary wide photo.
mac-mini.jpg ............... slide 21, Mac Mini close-up
linux-server.jpg ........... slide 21, Linux server close-up
phone-coffee.jpg ........... slide 23, phone beside a cup of coffee

VIDEO (slide 15, files in assets/, not assets/img/)
Two files of the same 15 second Suzy take. The deck picks one by screen shape:
suzy-clip.mp4 .......... 16:9 (1920x1080), wide screens: projector, laptop, phone held sideways
suzy-poster-16x9.jpg ... 16:9 still shown before play
suzy-clip-9x16.mp4 ..... 9:16 (1080x1920), phones and other narrow portrait screens
suzy-poster.jpg ........ 9:16 still shown before play
Portrait screens at 3:4 or narrower get the 9:16 file; everything else gets 16:9. The frame
takes the shape of the chosen file. Rotating mid-clip does not restart it: the switch waits
until the clip is paused.
Nothing loads until slide 15 is on screen and the presenter has released it.
To replace a clip, overwrite the file with the same name. Encode like this (plays on iPhone Safari and Android Chrome):
  ffmpeg -i in.mov -c:v libx264 -profile:v high -pix_fmt yuv420p -crf 23 -preset slow -c:a aac -b:a 128k -movflags +faststart out.mp4
Aim for about 25 MB or less for a 15 to 20 second clip.
If the chosen file is missing or fails, the slide shows "The Suzy clip failed to load." over the poster.
To use YouTube or Vimeo instead, put the URL in data-embed-url on the video-box in index.html.

ORG CHART (slide 22)
Edit the <li class="agent agent--named"> items in index.html (search for EDIT ME). Keep exactly 22.
Use class="agent agent--named"; a plain class="agent" is drawn as an empty outlined tile (a placeholder).

PRESENTER SYNC
The deck has 26 slides (slide 12, SEO and AEO, was added on 2026-12-03). The slide count
in functions/api/rotary-talk.js (TOTAL) must match the number of slides in index.html.
A presenter notes.json is keyed by slide number: notes written for the 25-slide deck need
slides 12 and later moved up by one.
Audience phones can only see slides up to the presenter's current slide.
The presenter page is /rotary-talk/present/ and needs the presenter key, which is not in this repo.
The slide cap is served by functions/api/rotary-talk.js.
Phones check the slide position every 1.5 seconds while following, and about once a minute
after "Release all slides". The position is cached briefly at the edge, so most phones
follow within a few seconds, but a phone reaching a different Cloudflare location can lag
by up to about 60 seconds. If that matters, wait a moment on key slides.
