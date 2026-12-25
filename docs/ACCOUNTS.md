# Accounts (Sign in with Google)

Accounts are optional. The planner, Sprout and every public page work without one. Google is the only way to sign in; there are no passwords.

An account currently does two things: Sprout chats on a shared browser are kept apart per account, and team admins can open Settings. Chats, fields and drafts still live in the browser. They are **not** saved to the account yet.

## Set up

1. In [Google Cloud Console](https://console.cloud.google.com/auth/clients), configure the consent screen with an **External** audience, then create an OAuth client of type **Web application**.
2. Add these **Authorized redirect URIs**. They must match exactly:
   - `https://soilsense.earth/api/auth/google/callback`
   - `http://localhost:8787/api/auth/google/callback` (local development)
3. Publish the app (**Audience → Publish app**) before launch. Soil Sense asks only for `openid email`, which Google exempts from its test-user limit, so sign-in works for everyone meanwhile.
4. Apply the migration **before** deploying, because the new Worker reads a column it adds:

   ```bash
   npm run db:migrate:remote
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put ADMIN_EMAILS   # comma-separated Google emails
   npm run deploy
   ```

Locally, put the same three names in `.dev.vars` and run `npm run db:migrate:local`, then `npm run dev:offline`. Open `http://localhost:8787`, not `127.0.0.1` or the Vite port: the sign-in cookie belongs to the host you start on, and Google returns to the registered one.

Sign-in always runs on `SITE_ORIGIN` (`wrangler.jsonc`), because the site also answers on `www`, plain `http` and `workers.dev`, and Google refuses addresses it does not know. Someone who starts there is moved to `SITE_ORIGIN` and stays on it. If you deploy to another address, change `SITE_ORIGIN` and the redirect URI together.

Without the client ID and secret, choosing **Continue with Google** says sign-in isn't set up. The rest of the site is unaffected.

### Turning sign-in off or rolling back

To stop new sign-ins without rolling back, run `npx wrangler secret delete GOOGLE_CLIENT_SECRET`. To also sign everyone out, delete every session (command below).

**Avoid rolling back to the Worker before this one.** It lets anyone create a password account and lets every account open Settings. If you must, keep Settings closed the whole time:

1. In the Cloudflare dashboard, add a WAF custom rule that blocks paths starting with `/api/admin` on every address the site answers on. This also blocks `ADMIN_TOKEN` scripts. The rule does not cover `workers.dev`, so turn that address off too.
2. End every session, old and new:

   ```bash
   npx wrangler d1 execute fieldshift --remote --command "DELETE FROM sessions"
   ```

3. Run `npx wrangler rollback`. Keep the rule until this version is live again.

The migration can stay. Accounts linked to Google cannot use their old password on the old Worker.

## Who can use Settings

Settings edits the live phone agent and shows call logs. Only emails in `ADMIN_EMAILS` can open it; if it is unset, nobody can by signing in. Each must be a Gmail or Google Workspace address: at any other provider an address can pass to a new owner while the old one's Google account keeps it, so those are ignored. The list is checked on every request: remove someone's email to end their access. `ADMIN_TOKEN` still works for scripts.

## How it works

`/api/auth/google` redirects to Google with a one-time `state`, `nonce` and PKCE challenge, whose secrets wait in a 10-minute HttpOnly cookie. `/api/auth/google/callback` checks them, exchanges the code directly with Google and checks the ID token's issuer, audience, expiry, nonce and verified email. Google's tokens are then discarded. Sessions last 30 days; D1 stores only a hash of the session token. Signing out deletes that row, which makes the browser's cookie useless; the cookie itself stays until it expires. A second cookie, `ss_signed_in=1`, tells the page that someone may be signed in, so it waits when the session check fails. It grants nothing.

Signing out or switching accounts in one tab normally updates the others straight away, and at the latest when you return to them. If sign-out can't reach the server, the app says so and you stay signed in.

People are recognized by Google's permanent account ID, not their email. We store that ID, the email address, whether Google runs that mailbox, and the creation time.

### Accounts from the old password form

The old form never verified emails, so its passwords and sessions stop working. Signing in with Google using the same verified email takes over the existing account and keeps its ID.
