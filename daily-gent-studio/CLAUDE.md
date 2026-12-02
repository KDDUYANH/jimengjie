# Daily Gent Studio — Claude build handoff

Read START_HERE.md and BUILD_HANDOFF.md before editing. This is a working existing app, not a blank starter.

## Product

Vietnamese personal content studio for a masculine, understated old-money / realistic aesthetic. User character name: kd. Keep the current polished emerald/ivory UI and the owner review step before export. The user's real photos and face vectors are not included in this source package.

## Stack and startup

- Node.js 24+, ES modules, Express 5, built-in node:sqlite.
- Frontend is vanilla JavaScript/CSS served directly from dist/. No bundler and no npm run build step are needed.
- npm ci, npm run check, npm test, npm run start:cloud.
- Server listens on 0.0.0.0:3000. GET /api/health is a safe readiness check.
- Without Google OAuth config the web app intentionally shows setup; private workspace APIs require owner authentication. Do not remove authentication to make a demo work.
- Browser checks: npx playwright install chromium && npm run test:browser; or CHROMIUM_PATH=/usr/bin/chromium npm run test:browser on a machine with system Chromium.

## Behaviors to preserve

- Identity only comes from user-confirmed original photos. Generated images and pose/style/content references never enroll a face or train identity. Duplicate image hashes cannot span these roles.
- Pose handoff contains body joints only, not face/head landmarks or source ref pixels. Creative reference images stay out of identity input.
- Face vectors are encrypted in the browser with PBKDF2 SHA-256 (600,000 iterations) and AES-GCM-256. Password and non-extractable key stay in RAM. Never send plaintext embeddings or the face decryption key to the server.
- Locked metadata edits preserve existing ciphertext. Explicit forgetting / removal from identity deletes active vector links; historic backups retain their ciphertext.
- Drive is primary, SQLite and IndexedDB are caches/outboxes. Upload assets before manifest commit, verify readback, use requestId/baseRevision, and preserve conflicting local drafts.
- OAuth is owner-only with state, PKCE, CSRF and HttpOnly cookies. Keep secrets out of code and logs. ChatGPT connector credentials are not application credentials.
- Magnific: the private Nano Banana workflow stays a handoff (no direct MCP). Separately, server/magnific.js calls the public Magnific API (api.magnific.com, header x-magnific-api-key from MAGNIFIC_API_KEY) for Upscaler Precision/Creative and Flux 2 Pro identity portraits. Jobs are created only on an owner-confirmed request (confirmCharge), only the confirmed identity anchor may be sent as identity, outputs import as generated candidates. Without the key the status is "not configured"; never fake connected. No paid render/training runs automatically.
- Trend templates are editorial suggestions, not live ranking data. TikTok upload is manual. Embeddings/feedback do not update model weights.

## Current external dependencies

The owner chose to connect Google Drive later. Required environment variables are in .env.example. No real OAuth credentials are included. The latest recorded GitHub creation attempt was denied by the integration; the owner said they would create the private repo. This package does not prove a repo or live preview URL now exists. Verify live state before claiming deployment or push.

Build and test locally first. Report concrete remaining external configuration rather than simulating connected services. Keep frontend-only artifacts separate from the complete Node backend. Preserve bundled model files and third-party licenses. Do not put real personal photos, tokens, SQLite databases, private keys or .env into source control.
