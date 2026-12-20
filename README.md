# Touchline Manager

Offline football management game for phones (installable web app). No server, no account, saves stay on the device.

- Play: open the GitHub Pages link once in Chrome on Android, then menu > "Add to Home screen". After that it works offline.
- Run locally: `node tools/serve.mjs` then open http://localhost:8080
- Tests: `node tests/smoke.mjs 30`, `node tests/match.test.mjs`, `node tests/world.test.mjs`, `node tests/market.test.mjs 3`, `node tests/ui.test.mjs`, `node tests/calibrate.mjs 3000 quick`, `node tests/bias.mjs <seed>`
- Data rebuild: `python3 -I tools/build_data.py <raw_pages_dir> data`, then `node tools/gen_sw_list.mjs`

Architecture: see SPEC.md.
