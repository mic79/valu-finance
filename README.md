# Valu Finance

Personal finance tracker that keeps your data in your own Google Drive. Live at **https://finance.valu-app.com**.
The old address https://pwa.valu-app.com redirects there (Cloudflare Redirect Rule on the valu-app.com zone).

- Runs entirely in the browser (Vue). No build step is needed to develop: open the folder with any static server. Data is read and written directly to Google Sheets in the user's own Drive, using only the `drive.file` permission.
- `cloudflare-worker/` is the small sign-in helper (`valu-auth`) that exchanges Google sign-in codes for tokens. It stores nothing; the refresh token is returned to the browser encrypted.
- `dev/` is a development copy published at `/dev/`.

## Deploy

Cloudflare Worker `valu-finance` (static assets, see `wrangler.jsonc`), connected to this repo: every push to `main` deploys.
On deploy, `scripts/build.mjs` copies the app to `dist/` and precompiles every Vue template, so production runs Vue's runtime-only build and the Content-Security-Policy needs no `'unsafe-eval'`.
Files listed in `.assetsignore` are never published. Security headers are in `_headers`.
Bump `version.js` on every release so installed apps pick up the update.

Privacy policy: https://valu-app.com/privacy/ · Website: https://valu-app.com/finance/

Formerly developed in the `valu-pwa` folder of `mic79/vivido-design`.
