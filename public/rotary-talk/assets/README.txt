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
flame-finish-logo.png ...... slides 4 and 27, Flame & Finish logo
warehouse-showroom.jpg ..... slide 4, warehouse or showroom
warehouse-gate.jpg ......... slide 6, warehouse gate with the guard on duty
release-authorization.png .. slide 6, the real Release Authorization (customer details blurred in the file), shown whole
quarterly-count.jpg ........ slide 8, staff counting stock with a clipboard or tablet
ai-slop-flyer.jpg .......... slide 9, generic AI "slop" flyer, portrait 4:5
flame-finish-ad.jpg ........ slide 9, real Flame & Finish ad, portrait 4:5
rotarycebu-home-desktop.jpg  slide 13, rotarycebu.org homepage on a computer, square, shown whole
rotarycebu-home-phone.jpg .. slide 13, the same homepage on a phone (780x1400), laid over the corner on wide screens
suzy-grid.jpg .............. slide 14, ONE square screenshot of Suzy's page grid (covers all 9 tiles)
suzy-tile-1.jpg to suzy-tile-9.jpg ... slide 14, OR nine single square posts
commercial-shoot.jpg ....... slide 17, traditional shoot with models, crew and lights
home-lab-rack.jpg .......... slide 21, home lab photo. The current file is a portrait clip with black bars
                             baked in; the "ph--homelab" class crops the bars. Remove that class from the
                             figure in index.html if you replace it with an ordinary wide photo.
mac-mini.jpg ............... slide 22, Mac Mini close-up
linux-server.jpg ........... slide 22, Linux server close-up
phone-coffee.jpg ........... slide 24, phone beside a cup of coffee

VIDEO (slide 16, files in assets/, not assets/img/)
Two files of the same 15 second Suzy take. The deck picks one by screen shape:
suzy-clip.mp4 .......... 16:9 (1920x1080), wide screens: projector, laptop, phone held sideways
suzy-poster-16x9.jpg ... 16:9 still shown before play
suzy-clip-9x16.mp4 ..... 9:16 (1080x1920), phones and other narrow portrait screens
suzy-poster.jpg ........ 9:16 still shown before play
Portrait screens at 3:4 or narrower get the 9:16 file; everything else gets 16:9. The frame
takes the shape of the chosen file. Rotating mid-clip does not restart it: the switch waits
until the clip is paused.
Nothing loads until slide 16 is on screen.
To replace a clip, overwrite the file with the same name. Encode like this (plays on iPhone Safari and Android Chrome):
  ffmpeg -i in.mov -c:v libx264 -profile:v high -pix_fmt yuv420p -crf 23 -preset slow -c:a aac -b:a 128k -movflags +faststart out.mp4
Aim for about 25 MB or less for a 15 to 20 second clip.
If the chosen file is missing or fails, the slide shows "The Suzy clip failed to load." over the poster.
To use YouTube or Vimeo instead, put the URL in data-embed-url on the video-box in index.html.

ORG CHART (slide 23)
Edit the <li class="agent agent--named"> items in index.html (search for EDIT ME). Keep exactly 22.
Use class="agent agent--named"; a plain class="agent" is drawn as an empty outlined tile (a placeholder).

DECK
The deck has 27 slides (slide 12, SEO and AEO, and slide 13, the website, were added on 2026-12-03). It is one standard
deck run from the computer at the front: arrow keys, Page Up/Down, Space, Home/End, clicks
and swipes move through every slide. #N in the URL opens slide N.
