# Guidelines

- For new DOM/browser API usage, use `app.ownerDocument` and `app.ownerWindow` instead of globals; without `app`, derive them from the mounted node's `ownerDocument` and its `defaultView`.
- When overriding properties of an existing type, prefer `Merge<Base, Overrides>` from `@excalidraw/common/utility-types` over `Omit<Base, keyof Overrides> & Overrides`.

# This repo is public

Anyone can read this repo and its whole git history. Everything sensitive stays on the VPS, never here.

- Never commit secrets: tokens (`GITHUB_TOKEN`), logins (`MCP_USER`, `MCP_PASSWORD`, the Caddy login), password hashes, private keys, or `.env` files with real values. Code reads them from the server's environment (`process.env`); docs name the variable and use a placeholder such as `<a long password>`.
- Never commit server data: `whiteboard-sync/data/` (boards, journals, share links, OAuth tokens), the contents of the private images repo, or real board ids, share tokens and personal contact details in examples, tests and fixtures.
- Keep the VPS's real config (the Caddyfile, service files, firewall rules) on the VPS. The README may show a redacted example.
- Keep `whiteboard-sync/.gitignore` covering anything new that is written at runtime or holds a secret.
- Before committing, check the diff for the above. A secret that was pushed is leaked even if a later commit removes it: say so, so it can be rotated.

# Deploying

Every push to `master` (a direct push or a merged pull request) deploys itself: `.github/workflows/deploy.yml` tests, builds, updates the server and uploads the app. See "Deployment" in `whiteboard-sync/README.md`. So only push to `master` what may go live.

After a push to `master`, check that the Deploy workflow succeeded, and tell the user whether it's live.

Some things on the VPS aren't deployed by it: environment variables, the Caddyfile, system packages, and the installed copy of `whiteboard-sync/deploy/update-server.sh`. When a change needs one of these, give the user a prompt for the agent on the VPS:

- Give it before the change goes to `master`, unless it has to be done after.
- Put the prompt in the chat, in a code block the user can copy. Never commit it to the repo.
- Make it complete on its own: the steps in order, any new or changed environment variables by name, any Caddy change, and how to check that it worked.
- Follow "This repo is public" in the prompt too: name variables and use placeholders, never real values.
- The logs of the workflow are public as well: nothing that runs in it may print secrets, board ids or the server's log.
