# ZUNOZA

Ai Photo and Video Creator

Type an idea, pick a shape, get a photo. The first version makes photos only and runs on Cloudflare's free plan.

## How it works

- `public/` is the website. Finished photos are kept in the visitor's own browser.
- `src/` is the Cloudflare Worker. It checks the invite code, checks the idea is safe, and asks Workers AI (FLUX.2 klein 4B) for the photo.
- A D1 database counts photos per invite and for the whole app each day (UTC). The app stops before the free daily allowance runs out.

## Run it

```sh
npm install
npm test
npx wrangler d1 create zunoza             # put the id it prints in wrangler.jsonc
npx wrangler d1 migrations apply zunoza --remote
npm run deploy
```

Add an invite, then share the link `https://<your-site>/#invite=<code>`:

```sh
npx wrangler d1 execute zunoza --remote \
  --command "INSERT INTO invites (code, label) VALUES (lower(hex(randomblob(12))), 'First tester') RETURNING code"
```
