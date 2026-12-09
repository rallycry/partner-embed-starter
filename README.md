# Rally Cry Partner Embed Starter

Integrate live Rally Cry tournament discovery, chromeless competition views (`?noLayout=1&embed=1`), and zero-PII OIDC account linking into any external game launcher, venue client, campus portal, or tournament hub.

This repository is a working host reference application wired to a live Rally Cry backend. Nothing in the competition or auth path is stubbed: discovery queries Rally Cry's Developer API, each competition opens a live embedded Rally Cry page in an `<iframe>`, and sign-in runs a real OpenID Connect + PKCE (`S256`) handshake.

Try the [hosted ggCircuit demo](https://ggcircuit-demo.rallycry.gg/) in your browser. It opens directly to the ggCircuit test org on Rally Cry Dev and creates a synthetic player when you sign in.

## Quickstart in 60 seconds

1. Clone the starter and run the guided setup from your terminal on macOS or Linux, or from Git Bash on Windows x64.

   ```bash
   git clone https://github.com/rallycry/partner-embed-starter.git
   cd partner-embed-starter
   ./quickstart
   ```

   Quickstart reuses Bun and cloudflared when they're already on your `PATH`. On first run it downloads any missing tools from their official releases, verifies the downloads, and keeps them in `.quickstart/` inside the checkout. It uses `curl` and the platform's archive utilities. If you already have the tools, `bun run quickstart` also starts the wizard directly.

2. Paste the `rc_connect_...` setup code from your Rally Cry contact and accept the HTTPS tunnel prompt for hosted Rally Cry. The wizard saves your connection in `.env.local` and opens the launcher. You can also choose **Rally Cry Dev** or **Local Rally Cry** and use a Developer API key directly.

   Pass `--reconfigure` to replace saved connection settings while retaining the OIDC client secret, or `--no-open` to skip opening browser tabs.

3. Try the three core flows once the starter opens:
   - **Browse and open a competition**: select any tournament card in your native discovery grid to load the chromeless Rally Cry embed.
   - **Theme it live**: open the **Inspector** drawer (top right) and switch presets or colors to restyle the iframe over `postMessage` without reloading.
   - **Sign in** using your organization's configured provider. The starter's demo provider creates a fresh test player each time you approve consent.

### What is real vs. what stands in for your app

| Component | Role in this starter | When integrating into your app |
| --- | --- | --- |
| Browser shell (`src/App.tsx`, `CompetitionDiscovery.tsx`) | Reference UI showing custom tournament filtering, embed container, and live integration inspector | Your own client UI, navigation, and competition browser |
| Backend proxy (`server/index.ts`, `server/rallycryClient.ts`) | Keeps your `rck_...` API key off the client, registers allowed origins/OIDC, and proxies `/developer/v1/*` | Your backend API calling Rally Cry's Developer API |
| Built-in OIDC provider (`server/oidc.ts` at `/partner-oauth`) | Shows consent and creates fresh synthetic players | Your own OIDC identity provider (or your backend's token/identity layer) |
| Competition iframe (`/<orgKey>/competition/<id>?noLayout=1&embed=1`) | Live Rally Cry competition workflow without Rally Cry's outer navigation chrome | The same live Rally Cry URL embedded in production |

```text
+-----------------------------------------------------------------------+
| Partner Browser Shell (http://localhost:4300)                         |
|                                                                       |
|  1. Discovery Catalog --------> GET /api/competitions                 |
|  2. Theme & SSO Controls                                              |
|  3. <iframe src="<webBase>/<orgKey>/competition/<id>?noLayout=1&embed=1...">  |
|       ^                                                               |
|       +-- window.postMessage (rc:embed:theme / auth:sso / ready)      |
+-------------------+-------------------------------+-------------------+
                    |                               |
                    v                               v
+---------------------------------+   +---------------------------------+
| Partner Server (:4301 in dev)   |   | Rally Cry Backend + Web         |
|  - server/rallycryClient.ts     |   |  - /developer/v1/me             |
|    holds rck_... server-side    +-->|  - /developer/v1/app-connection |
|  - /partner-oauth               |   |  - /developer/v1/competitions   |
|    OIDC discovery, JWKS, /token <---+  - Auth issuer + Competition UI  |
+---------------------------------+   +---------------------------------+
```

---

## Walkthrough: exploring the demo

If you ran `./quickstart` with an `rc_connect_...` code or saved credentials, the starter connects automatically on startup. Otherwise, open the starter locally at `http://localhost:4300` and paste an `rc_connect_...` string into the top bar (or expand **Manual fields** to enter an API base, Web base, and `rck_...` key).

### 1. Self-service connection & sandbox invite

Connecting uses these calls from `server/index.ts` with your API key:

1. `GET /developer/v1/me` verifies the key and returns your organization key, granted scopes, current `embedOrigins`, and any `linkedOrganizations` connected via private organization affiliation tags.
2. When the key includes `app_connection:write`, `PUT /developer/v1/app-connection/launcher` registers the exact origin for this checkout and its local `/partner-oauth` provider. One setup code supports up to ten active checkouts. The starter renews its registration while running, and abandoned endpoints expire after 30 minutes. Each checkout keeps its own OIDC client secret in `.env.local`, so restarting one launcher with a new tunnel only replaces that checkout's endpoint.

Only direct loopback clients can connect or disconnect via `POST/DELETE /api/connection`. Forwarded requests (including cloudflared and ngrok), LAN clients, and cross-origin browser requests are refused with 403. The frontend and API use the same origin (Vite proxies the API in development); the server does not enable cross-origin access. `GET /api/connection` reports connection status without the API key or OIDC client secret.

If your setup payload included a Rally Cry invite URL, **Open sandbox org invite** sits at the bottom of the left sidebar so you can open and inspect the sandbox organization directly inside Rally Cry.

### 2. Custom tournament discovery

- Clicking **Competitions** fetches `GET /api/competitions`, backed by `GET /developer/v1/competitions?includeLinked=true&excludeStates=CONCLUDED&limit=50`.
- Results combine competitions run by your organization with active listed competitions across your linked partner leagues.
- Use the search box (`q`) and the **Organizations** list in the left sidebar (`organizationKey`) to slice the feed on the server, and the game pills to narrow it in the browser, before opening an embed.

### 3. Chromeless embed & live `postMessage` theming

Select any tournament card to open `CompetitionEmbedFrame`:

- The iframe loads `<webBase>/<orgKey>/competition/<id>?noLayout=1&embed=1&...`, hiding Rally Cry's navigation bars so the competition sits flush inside your container.
- The demo opens with the **ggLeap Demo** preset. Open **Inspector -> Theme & branding** to switch to another preset or customize **Mode**, **Font family**, the **Primary**, **Secondary**, **Canvas**, **Panels** and **Main actions** colors, **Radius** (0–24px) and **Glass opacity**.
- Every tweak sends a `rc:embed:theme` payload into the iframe over `postMessage` without reloading the page.
- **Embed snippet** generates copy-pasteable `<iframe>` + `postMessage` code matching your current settings, and **Bridge traffic** shows every live message exchanged between host and iframe.

### 4. OIDC consent and fresh demo players

1. Open a competition and select **Sign in with Partner SSO**.
2. The consent screen shows the required demo account ID. Username, display name and email are independent opt-ins, available when requested by the OIDC client. All are off by default.
3. Select **Allow and sign in**. The provider issues a new opaque subject and generates only the profile fields you selected. The live Rally Cry iframe resumes with a newly provisioned test player.
4. Select **End session** before handing off a shared station. Start sign-in again to try another clean player.

Select ggCircuit under **Organizations** on Dev to see the sandbox competitions with open registration. The starter uses fictional profile data. Automatic app connection requests only an opaque ID. To exercise the optional checkboxes on Dev, a Rally Cry workspace administrator with root access can enable **Allow Opaque Subject** and add only `partner.example` to the sandbox provider’s allowed email domains in **Organization SSO** after registering the issuer. Repeat the setup after replacing the issuer. A real partner integration should return a stable opaque subject for each authenticated player.
---

## Integrating into your application

### 1. Keep your Developer API client server-side

Do not ship `rck_...` API keys in browser code, desktop launchers, or mobile clients. Adapt `server/rallycryClient.ts` on your backend with `Authorization: Bearer <apiKey>`:

- `competitions:read`, `entries:read`, `matches:read`: discover linked competitions and read competition data.
- `app_connection:write`: staff-granted scope required if your service updates allowed `embedOrigins` or OIDC `ssoProvider` settings via `/developer/v1/app-connection` rather than Rally Cry staff settings.

Protect any equivalent of `/api/connection` in your own application as a privileged administrative operation: require authenticated administrators with explicit authorization, enforce CSRF protection for browser sessions, and keep credentials in server-side secret storage. Do not expose a public connection-management API merely because public users can view embeds; the starter's loopback-only restriction is intended for local demos.

### 2. Register embed origins & OIDC (`GET/PUT /developer/v1/app-connection`)

Configure which origins may frame Rally Cry competitions and which OpenID Connect issuer signs your players in:

```http
PUT /developer/v1/app-connection
Authorization: Bearer rck_...
Content-Type: application/json

{
  "embedOrigins": [
    "https://app.partner.example",
    "https://portal.partner.example"
  ],
  "ssoProvider": {
    "label": "Partner Account",
    "issuerUrl": "https://auth.partner.example/oauth2",
    "clientId": "rallycry-embed-prod",
    "clientSecret": "your-oidc-client-secret",
    "enabled": true,
    "tokenAuthMethod": "CLIENT_SECRET_BASIC"
  }
}
```

- `embedOrigins`: exact `https://host[:port]` origins allowed in Rally Cry's `Content-Security-Policy: frame-ancestors` header and accepted by the iframe `postMessage` bridge.
- `replaceIssuer`: optional top-level boolean. Only set it deliberately when replacing an issuer and accepting that existing player links may be orphaned; do not automatically retry a permanent issuer change rejected with 409.
- `ssoProvider`: automatically sets `allowOpaqueSubject: true` so `sub`-only tokens succeed without requiring `email`.

### 3. Query competitions (`GET /developer/v1/competitions`)

| Query parameter | Type | Description |
| --- | --- | --- |
| `includeLinked` | `boolean` | Include competitions owned by organizations sharing a private link tag with yours |
| `organizationKey` | `string` | Filter to a single organization slug |
| `q` | `string` | Case-insensitive search query |
| `excludeStates` | `string` | E.g. `CONCLUDED` to omit completed competitions |
| `limit` | `number` | Page size (e.g. `50`) paired with cursor pagination via `nextCursor` |

Each record includes `id`, `name`, `state`, organization identifiers, the competition `image` and description when set, and the catalog game reference.

### 4. Frame competitions & implement the `postMessage` bridge

Load the iframe with `?noLayout=1&embed=1` plus initial theme tokens.

```text
https://<webBase>/<organizationKey>/competition/<competitionId>?noLayout=1&embed=1&mode=dark&primary=%235da9e9&secondary=%23365570&bg=%23171a1c&surface=%23222936&action=%23a2d0ff&radius=12&glass=0.86&fontHeading=Inter&fontBody=Inter
```

Supported URL parameters: `noLayout=1&embed=1` (required), `mode` (`dark` | `light`), `primary`, `secondary`, `bg`, `surface` (panels), `action` (main actions), all hex colors, `radius` (`0`–`24`), `glass` (`0.5`–`1`), `fontHeading`, `fontBody` (theme font names such as `Inter`, `Poppins`, `Manrope`, `Plus Jakarta Sans`, `Space Grotesk`), and `hideBranding=1`. Add `allow="clipboard-write"` on the `<iframe>` so invite-copy actions inside competitions work cleanly.

Validate that `webBase` is an HTTP or HTTPS URL before rendering an iframe. Always check the sending origin and `event.source === iframe.contentWindow` before handling messages. The starter accepts the configured web origin and same-protocol, same-port Rally Cry subdomains for organization-domain redirects, and sends messages only to the exact verified origin (never `"*"`). `GET /v2/embed/frame-origins?orgKey=<org>` returns only `{ origins: string[] }`, not organization keys.

Add `fitContent=1` when the host owns scrolling. Size the iframe to its reported content height and send the distance from the iframe’s top and bottom to the visible portion of the host’s scroll container. The embed uses those insets to place dialogs on screen.

Set the iframe element’s CSS `color-scheme` to the same light or dark mode sent in the theme. This lets the host background show through instead of the browser painting a default iframe canvas.

**Host -> Embed (`iframe.contentWindow.postMessage`)**

| Type | Payload | Behavior |
| --- | --- | --- |
| `rc:embed:theme` | `{ type: "rc:embed:theme", theme: { mode, primary, secondary, bg, surface, action, radius, glass, fontHeading, fontBody, hideBranding }, hostSignIn? }` | Updates theme tokens live. Set `hostSignIn: true` if the host can handle sign-in requests from the iframe. |
| `rc:embed:viewport` | `{ type: "rc:embed:viewport", top, bottom }` | Positions dialogs inside the visible part of a content-sized iframe. Send pixel insets when the host scrolls or resizes. |
| `rc:embed:auth:sso` | `{ type: "rc:embed:auth:sso" }` | Begins OIDC + PKCE sign-in; Rally Cry resolves the provider from the verified parent origin and competition organization |
| `rc:embed:session:reset` | `{ type: "rc:embed:session:reset" }` | Clears the Rally Cry session inside the iframe (call before switching logged-in players on shared PCs/kiosks) |

**Embed -> Host (`window.addEventListener("message", ...)`)**

| Type | Payload | Behavior |
| --- | --- | --- |
| `rc:embed:ready` | `{ type: "rc:embed:ready", version: 1, competitionId, authenticated, subject }` | Emitted when the bridge initializes and on auth changes (`subject` is the partner OIDC `sub` linked to the resolved provider, or `null` if no link or provider resolves; never a Rally Cry UID; wait for this before sending `rc:embed:theme` or `rc:embed:auth:sso`) |
| `rc:embed:height` | `{ type: "rc:embed:height", height, competitionId? }` | With `fitContent=1`, the content height ranges from `240` to `32000` px and includes the competition ID. |
| `rc:embed:auth:request` | `{ type: "rc:embed:auth:request", competitionId }` | The player clicked Sign In in an iframe whose host opted in. Start the host’s sign-in flow. The starter responds with `rc:embed:auth:sso` to use its configured OIDC provider. |
| `rc:embed:session:cleared` | `{ type: "rc:embed:session:cleared", competitionId }` | Confirms logout completed after `rc:embed:session:reset` |
| `rc:embed:auth:error` | `{ type: "rc:embed:auth:error", code, message }` | Reports SSO startup failure (such as `embed_provider_not_found` or an insecure HTTP origin blocking WebCrypto) |

### 5. Swap `/partner-oauth` for your production OIDC provider

1. Serve `/.well-known/openid-configuration` under `issuerUrl` advertising `authorization_endpoint`, `token_endpoint`, `jwks_uri`, and `S256` PKCE support.
2. Sign `id_token` JWTs with `RS256`, include `kid` in the JWT header, and publish public keys at `jwks_uri`. Rotate `kid` whenever signing keys change so Rally Cry's JWKS cache refreshes automatically.
3. Validate `client_id`, `client_secret` (`CLIENT_SECRET_BASIC` or `CLIENT_SECRET_POST`), `redirect_uri`, and the `S256` `code_verifier` at `/token`, and echo the caller's `nonce` in the `id_token`.
4. Use a stable, never-recycled `sub` per user. Email and name are optional (`allowOpaqueSubject` is enabled via `/developer/v1/app-connection`).
5. **Seamless SSO without a second login prompt**: `server/oidc.ts` shows a consent screen so you can test independent scope choices. In your production IdP, if a player already has an active launcher or web session, `/authorize` can issue the `302` redirect with `?code=...&state=...` immediately without user interaction. When `rc:embed:ready` reports `authenticated: false`, you can trigger `rc:embed:auth:sso` automatically for logged-in users.

---

## Hosted ggCircuit deployment

The hosted demo uses `wrangler.jsonc` and `server/hosted.ts`, with the same React app and consent flow as Quickstart. It uses its own scoped ggCircuit Dev API key and renews its launcher registration on demand and every ten minutes. The exact-host route takes precedence over the Rally Cry wildcard route, and the custom domain supplies DNS and TLS.

For an update, run `bun run build` and `wrangler deploy` with the Rally Cry Cloudflare account. Keep `RC_API_KEY`, `PARTNER_OIDC_CLIENT_SECRET`, and `PARTNER_OIDC_SIGNING_KEY` in Cloudflare Workers secrets. The signing key is an RS256 private JWK serialized as JSON.

## Hosted tunneling & local Rally Cry development

### Using a remote Rally Cry backend from your laptop

Hosted Rally Cry servers require a public `https://` host origin for both iframe `Content-Security-Policy: frame-ancestors` and `/partner-oauth` OIDC discovery, JWKS, and token exchange (they cannot reach `http://localhost:4300`):

1. Install [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) (`brew install cloudflared` on macOS) and run `bun run quickstart` — the wizard offers to launch an automatic `cloudflared tunnel --url http://localhost:4300` and open the resulting `https://<slug>.trycloudflare.com` URL for you.
2. Or run your own HTTPS tunnel (`cloudflared tunnel --url http://localhost:4300`, ngrok, etc.), set `PUBLIC_ORIGIN=https://<your-tunnel-host>`, and open the starter at `https://<your-tunnel-host>`.

Use the local starter to manage the connection; hosted tunnel visitors can browse, theme, and sign in but cannot change the connection. When sharing a sandbox, use separate sandbox organizations or a shared stable issuer and secret; a single org has one SSO provider, so separate ephemeral tunnel issuers still replace one another.

Always open the starter via `http://localhost:4300` or an `https://` origin rather than an `http://192.168.x.x` LAN IP, because WebCrypto PKCE requires a secure browser context.

### Running against a local `universal-rally-cry` checkout

1. Start local Web (`:4000`) and API (`:9080`) with localhost HTTP OIDC allowed:

   ```bash
   RC_ORG_SSO_ALLOW_LOCALHOST=1 bun run stack:up web api
   ```

2. Seed a local sandbox organization linked to explicit target organizations via private tag `partner-sandbox-network` and generate an `rc_connect_...` code:

   ```bash
   bun run --cwd apps/api seed-partner-sandbox --link-orgs=company-clash
   ```

   Optional flags: `--org-key`, `--org-name`, `--api-base`, `--web-base` (`--link-orgs` is required; refuses production or non-local databases).

3. Run `bun run quickstart` in this repo and either paste the printed `connectionCode` or choose **Local Rally Cry**.

---

## Codebase map, configuration & troubleshooting

### Files

| File | Purpose |
| --- | --- |
| `scripts/quickstart.ts` | Interactive setup wizard (`bun run quickstart`), `.env.local` writer, dev process launcher, browser opener |
| `server/index.ts` | Hono API server (`/api/connection`, `/api/competitions`) and static `dist/` host in production |
| `server/rallycryClient.ts` | `rc_connect_` decoder and typed client for `/developer/v1/me`, `/app-connection/launcher`, `/competitions` |
| `server/localConnection.ts` | Shared loopback-only connection mutation policy |
| `server/localEnv.ts` | Persists local setup and OIDC client secret |
| `server/tunnel.ts` | Detects ephemeral tunnel origins and extracts cloudflared URLs |
| `server/oidc.ts` | Self-contained RS256 OIDC + `S256` PKCE provider mounted at `/partner-oauth` |
| `src/App.tsx` | Responsive starter shell, connection bar, preset/sidebar wiring |
| `src/components/CompetitionDiscovery.tsx` | Custom competition grid with search and linked-org filtering |
| `src/components/CompetitionEmbedFrame.tsx` | `?noLayout=1&embed=1` iframe host, origin/source-verified `postMessage` handler, SSO & reset actions |
| `src/components/InspectorDrawer.tsx` | Theme presets and controls, iframe session status, embed snippet, live message log |
| `src/shared/presets.ts` | Launcher and embed theme presets (`PARTNER_PRESETS`) |
| `tests/demo.test.ts` | Unit and integration tests covering codecs, OIDC consent, connection registration, and quickstart helpers |

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4301` (`dev`) / `4300` (`production`) | Port bound by `server/index.ts` |
| `NODE_ENV` | unset | Set to `production` by `bun run start` to serve built `dist/` alongside `/api` and `/partner-oauth` |
| `PUBLIC_ORIGIN` | Request origin | Public base URL registered in `embedOrigins` and OIDC `issuerUrl` behind proxies/tunnels |
| `RC_CONNECT_CODE` | unset | Pasteable `rc_connect_...` payload applied automatically at startup |
| `RC_API_BASE` / `RC_WEB_BASE` / `RC_API_KEY` | unset | Alternative startup credentials when not passing `RC_CONNECT_CODE` (optional `RC_ORG_KEY`, `RC_INVITE_URL`) |
| `PARTNER_OIDC_CLIENT_ID` | `partner-demo-client` | OIDC client ID registered with Rally Cry and expected by `/partner-oauth` |
| `PARTNER_OIDC_CLIENT_SECRET` | Random 24-byte `base64url` generated once and persisted in `.env.local` | Checkout's private OIDC client secret registered via `PUT /developer/v1/app-connection/launcher` |
| `PARTNER_SSO_LABEL` | `Partner SSO` | Label displayed for your sign-in provider |
| `PARTNER_OIDC_REDIRECT_URI` | Registered callback | Rally Cry callback to accept when the API key cannot register the provider |

### Scripts

```bash
bun run quickstart # Guided setup + start dev servers + open browser tabs (--reconfigure, --no-open)
bun run dev        # Start Hono backend (:4301) and Vite frontend (:4300) without interactive prompts
bun run build      # Build production frontend bundle to dist/
bun run start      # Run single-process production server on port 4300
bun run typecheck  # Typecheck src/, server/, scripts/, and tests/
bun test           # Run test suite (tests/demo.test.ts)
```

### Troubleshooting

- **`Partner SSO sign-in requires HTTPS or localhost`**: Open the UI on `http://localhost:4300` or an `https://` URL so `window.crypto.subtle` is enabled inside the iframe.
- **Manual OIDC setup**. If your API key cannot register the provider, set `PARTNER_OIDC_REDIRECT_URI` to the exact callback shown in Rally Cry’s SSO settings.
- **OIDC registration fails against hosted Rally Cry**: Make sure `PUBLIC_ORIGIN` is set to a public `https://` URL pointing at your starter so Rally Cry's backend can fetch `/partner-oauth/.well-known/openid-configuration` and `/partner-oauth/jwks.json`. Locally, ensure Rally Cry started with `RC_ORG_SSO_ALLOW_LOCALHOST=1`.
- **Connection change returns 403**: Open the local starter directly at `http://localhost:4300`; forwarded and LAN requests cannot change its connection.
- **`issuer_change_orphans_players`**: Retain the existing issuer or explicitly authorize issuer replacement through your administration workflow. The starter does not automatically replace a permanent issuer.
- **`API key lacks app_connection:write`**: Discovery still works, while `embedOrigins` and your OIDC provider must be configured in Rally Cry organization settings unless the API key grants `app_connection:write`.
- **Iframe refuses to load (`frame-ancestors`)**: Check **embedOrigins** in `/api/connection` matches the exact protocol, host, and port in your browser address bar.
