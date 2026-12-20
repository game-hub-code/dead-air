# How to play

Two options.

## Option A — fastest, no install (uses the pre-built files in client/dist)
Needs Python or Node already on your machine (most do).

```bash
cd client/dist
python3 -m http.server 8080
# or: npx serve .
```
Open http://localhost:8080 in a browser. Opening index.html directly by
double-clicking (file://) will NOT work — ES modules require a real server.

## Option B — dev mode (if you want to edit code / see live changes)
```bash
cd client
npm install
npm run dev
```
Open the URL it prints (default http://localhost:5173).

## Controls
WASD / Arrow keys move · Shift sprint · E interact · Esc pause

## Equipment (keys 1-5)
1 Pulse Scanner · 2 Noise Bomb · 3 Ghost Decoy · 4 Firewall · 5 Signal Cloak

## What to do
Recover 3 data fragments, open the security door (2 fragments, or the access
panel), then hold E at the extraction terminal for 2.5 seconds.

THE HUNTER is in the facility with you. It cannot see through walls. Break its
line of sight and sprint — it is faster than a walk and slower than a sprint.
Standing still is quiet; sprinting is loud; doors and terminals carry.
