# Holo Viewer

A browser viewer for the 3D models in the holo-web catalog. On a desktop the model opens in a 3D view; on an
Android phone with ARCore it stands on the floor in AR at real size, and animation buttons sit over the camera
image. There is no build step: the repo is plain HTML, CSS and JavaScript with the libraries vendored in `vendor/`.

The models, their files and their animations come from a separate holo-web API (not in this repo). Without a
running API instance the catalog is empty.

## Features

- **Catalog** (`index.html`): model cards from `GET /api/v1/catalog`, re-checked every 60 s with `If-None-Match`
  (a 304 reuses the cached copy). Entries whose `min_app_version` is newer than the client's `APP_VERSION` are
  hidden. Data from the API reaches the DOM only through `textContent` and checked URLs.
- **3D view** (`view.html?model=<id>`): SceneView Web on Filament. The GLB is downloaded with a progress bar while
  the engine starts, then handed to SceneView as a `blob:` URL. The viewer applies the rest pose itself and frames
  the model by its `height_m`, because SceneView framed Mixamo models (rotated root, centimetres) lying down.
- **Catalog animations**: SceneView cannot load an animation from a separate file, so `js/glb-merge.js` copies the
  clips into the model's GLB by bone name before loading. Animations for the same `rig_id` play. Approved
  animations made for another skeleton (`same_rig: false`) are shown greyed out; if fewer than half the bones
  match, the clip is skipped.
- **WebXR AR on the page** (`js/webxr-ar.js`, three.js r186): an `immersive-ar` session with `hit-test` required and
  `dom-overlay` and `local-floor` optional. A reticle marks the floor, a tap places the model facing the viewer
  and the next tap moves it. A directional light casts soft shadows onto a transparent shadow plane. Clip
  buttons in the overlay switch animations with a 0.25 s cross-fade through `AnimationMixer`; built-in clips and
  catalog clips are marked differently, and ■ stops. Taps on the buttons are kept from moving the model
  (`beforexrselect`).
- **Fallbacks when WebXR AR is missing** (`js/ar.js`): AR Quick Look with the catalog's USDZ on iOS, Google Scene
  Viewer with the GLB on Android, a QR code to the same page on a desktop. User scaling is off, since the API
  already stores models in metres. If ARCore is not installed, the page links to Google Play Services for AR and
  checks again when the user comes back; in browsers without WebXR (in-app browsers, for example) it suggests
  opening the page in Chrome.
- **AR simulator for development** (`js/dev/`): replaces `navigator.xr` with a fake device that "sees" a virtual
  room (a floor with a 0.5 m grid and a few boxes) instead of a camera. The same `js/webxr-ar.js` runs against it:
  `immersive-ar`, hit-test from the screen centre against horizontal surfaces only, no floor found for the first
  1.2 s (as with ARCore), dom-overlay, `select`. `dev/phone.html?model=<id>` shows the page in a phone-sized frame
  (Pixel 8, iPhone 15/16, Galaxy A, iPhone Pro Max, with rotation); `view.html?model=<id>&xrsim=1` runs it
  without the frame.

Simulator controls:

| Input | Action |
|---|---|
| drag | turn the "phone" |
| click / tap | tap the screen: place or move the model |
| WASD / arrows, Shift | walk, faster |
| Q / E | lower / raise the phone |
| two fingers | walk (touch screen) |

The flag lives in the tab's `sessionStorage`; `?xrsim=0` or the "XR SIM ✕" button turns it off.

## Layout

```
index.html, view.html     catalog page and model page
dev/phone.html            phone frame around view.html in simulator mode
css/app.css               styles
js/config.js              default API address, APP_VERSION, catalog poll interval
js/api.js                 API client: ETag catalog, GET /models/{id}, errors by error.code
js/catalog-page.js        catalog page
js/viewer-page.js         model page: SceneView view, downloads, animation list, AR button
js/glb-merge.js           copies catalog animation clips into the model GLB by bone name
js/webxr-ar.js            WebXR AR with three.js
js/ar.js                  Quick Look / Scene Viewer / QR fallbacks
js/dev/xr-sim*.js         WebXR AR simulator
scripts/serve.py          static server for share.sh (127.0.0.1 only, no-cache, live API address)
scripts/share.sh          server + Cloudflare quick tunnel, prints an HTTPS link and a QR code
vendor/                   Filament.js, sceneview.js 4.48.0, three.js r186 (core, GLTFLoader and its deps), qrcode-generator
environments/             IBL environment for the 3D view
```

## Running

No build and no install. Any static server works for a desktop check:

```sh
python3 -m http.server 8080
# http://localhost:8080/                  catalog
# http://localhost:8080/view.html?model=<id>
```

The API address is `DEFAULT_API` in `js/config.js`. `?api=https://<host>` overrides it, and the browser remembers
the value in `localStorage`.

WebXR needs a secure context, so a phone has to open the page over HTTPS. `scripts/share.sh` starts
`scripts/serve.py` on `127.0.0.1:8090`, opens a Cloudflare quick tunnel to it (`cloudflared` is downloaded once if
it is not installed), checks `/api/v1/health` on the API and prints the link with a QR code:

```sh
bash scripts/share.sh
VIEWER_PORT=8091 bash scripts/share.sh
HOLO_API=https://<api-host> bash scripts/share.sh
```

Without `HOLO_API` the script reads the API address from `../holo-web/.friend/url` (written by holo-web's
`npm run friend`) on every request for `js/config.js`, so restarting the API tunnel needs no edits here. The
viewer's own trycloudflare address changes on every run.

## Tests

There are no automated tests. The AR simulator above is the way to run the AR code without a phone.

## Tech stack

Plain JavaScript (classic scripts plus ES modules through an import map), three.js r186 for AR, SceneView Web
4.48.0 on Filament.js for the 3D view, WebXR Device API (hit-test, dom-overlay), AR Quick Look, Google Scene
Viewer, Python's `http.server` and Cloudflare quick tunnels for sharing. Libraries are vendored rather than loaded
from a CDN.

## Status and limitations

This is a prototype. What it does not cover:

- AR is drawn by three.js, not SceneView. In sceneview-web 4.48 the AR part (`ARSceneView`, hit-test, anchors) is
  only a Kotlin/JS API and is not exported to `sceneview.js`, so the 3D view and the AR session use two engines.
- No animation buttons in AR on iPhone. iOS Safari has no WebXR, so AR goes to Quick Look, which plays one
  animation from the USDZ.
- `holo_*` effects from the catalog are not drawn; that would need custom Filament materials.
- No retargeting: animations made for another skeleton do not play.
- The simulator cannot show phone performance, real lighting, tracking stability or Quick Look. Device behaviour
  needs checking on real phones, and this README does not claim results for any particular device.
- The UI text is in Russian.
- It depends on the holo-web API, which is not part of this repo.

Newer work (a shared core, a holo effects engine and an effects studio, with SceneView removed) is on the
`holo-effects` branch and is not merged into `main`.

The code was written with Claude Code as a coding agent, working from the owner's specs and reviews.
