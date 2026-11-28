# Canopy UI Experiments

Four parallax canopy viewports served by a zero-dependency local HTTP server (`server.js`), with a floating top-right scene switcher dropdown.

## Run

```bash
make run
# or
node server.js
# or
bun server.js
# or
npm run dev
```

Default URL: `http://127.0.0.1:4173` (override with `make run PORT=3000`, `PORT=3000 node server.js`, or `node server.js --port 3000`).

## Routes

- `/` or `/summer` — Summer Sky Canopy (`summer.html`)
- `/overcast` — Overcast Sky Canopy (`overcast.html`)
- `/moonlit` — Moonlit Night Canopy (`moonlit.html`)
- `/snow` — Snow Canopy (`snow.html`)

## Structure

- `summer.html`, `overcast.html`, `moonlit.html`, `snow.html` — Scene pages
- `shared/canopy.css` — Shared foliage framing, content stage, and floating switcher styles
- `shared/canopy.js` — Shared breeze & pointer parallax loop (`window.Canopy`)
- `shared/switcher.js` — Floating top-right theme selector (`CANOPY_THEMES`)
- `assets/<theme>/` — Extracted WebP foliage layers
