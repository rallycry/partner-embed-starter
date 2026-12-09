import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { Hono } from "hono"
import { ensureOidcClientSecret } from "./localEnv"
import { exportJWK, generateKeyPair, importJWK, SignJWT, type CryptoKey, type JWK } from "jose"

interface Claims {
  sub: string
  preferred_username?: string
  name?: string
  email?: string
  email_verified?: true
}

interface Authorization extends Timed {
  clientId: string
  redirectUri: string
  state: string
  codeChallenge: string
  nonce: string
  scopes: string[]
}

interface Timed {
  expiresAt: number
}

export interface OidcRecordStore<T extends Timed> {
  put(key: string, record: T): Promise<void>
  read(key: string): Promise<T | undefined>
  take(key: string): Promise<T | undefined>
}

function memoryStore<T extends Timed>(): OidcRecordStore<T> {
  const records = new Map<string, T>()
  return {
    async put(key, record) {
      for (const [id, value] of records) {
        if (value.expiresAt <= Date.now()) records.delete(id)
      }
      records.set(key, record)
    },
    async read(key) {
      return records.get(key)
    },
    async take(key) {
      const record = records.get(key)
      records.delete(key)
      return record
    },
  }
}

async function remember<T extends Timed>(store: OidcRecordStore<T>, record: T) {
  const key = randomBytes(24).toString("base64url")
  await store.put(key, record)
  return key
}

let keyPairPromise: Promise<{ privateKey: CryptoKey; publicJwk: JWK; kid: string }> | null = null
const runtimeState = {
  clientId: process.env.PARTNER_OIDC_CLIENT_ID ?? "partner-demo-client",
  get clientSecret() {
    return process.env.PARTNER_OIDC_CLIENT_SECRET ||= ensureOidcClientSecret()
  },
  ssoLabel: process.env.PARTNER_SSO_LABEL ?? "Partner SSO",
}

async function createSigningKeys(configuredKey?: JWK) {
  const privateKey = configuredKey
    ? await importJWK(configuredKey, "RS256") as CryptoKey
    : (await generateKeyPair("RS256", { extractable: true })).privateKey
  const { kty, n, e } = configuredKey ?? await exportJWK(privateKey)
  const jwk = { kty, n, e }
  const kid = `partner-${createHash("sha256").update(JSON.stringify(jwk)).digest("hex").slice(0, 12)}`
  return {
    privateKey,
    kid,
    publicJwk: { ...jwk, kid, alg: "RS256", use: "sig" },
  }
}

export function getOidcRuntimeState() {
  return { ...runtimeState }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function secretEquals(expected: string, provided: string): boolean {
  const a = Buffer.from(expected)
  const b = Buffer.from(provided)
  return a.length === b.length && timingSafeEqual(a, b)
}

function readTokenClientCredentials(authHeader: string | undefined, body: URLSearchParams): {
  clientId: string
  clientSecret: string
} {
  if (authHeader && authHeader.toLowerCase().startsWith("basic ")) {
    const decoded = Buffer.from(authHeader.slice(6).trim(), "base64").toString("utf8")
    const colon = decoded.indexOf(":")
    if (colon >= 0) {
      return {
        clientId: decodeURIComponent(decoded.slice(0, colon)),
        clientSecret: decodeURIComponent(decoded.slice(colon + 1)),
      }
    }
  }
  return {
    clientId: body.get("client_id") ?? "",
    clientSecret: body.get("client_secret") ?? "",
  }
}

function renderConsentHtml(requestId: string, scopes: string[], ssoLabel: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Connect to Rally Cry</title>
  <style>
    * { box-sizing: border-box; }
    :root { color-scheme: dark; font: 16px/1.5 system-ui, sans-serif; background: #151922; color: #f7f8fa; }
    body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: clamp(16px, 5vw, 36px); }
    main { width: min(100%, 480px); background: #222936; padding: clamp(20px, 6vw, 36px); border-radius: 16px; }
    h1 { margin: 0 0 8px; font-size: 1.65rem; line-height: 1.2; }
    p { margin: 0; color: #c0cad8; }
    fieldset { padding: 0; border: 0; margin: 24px 0 0; }
    legend { margin-bottom: 10px; padding: 0; font-weight: 700; }
    .required, label { padding: 10px 12px; background: #2c3546; border-radius: 8px; }
    .required { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 12px; font-weight: 600; }
    .required small, .detail { color: #c0cad8; font-size: .875rem; font-weight: 400; }
    .detail { margin-top: 6px; }
    .choices { display: grid; gap: 6px; }
    label { display: flex; gap: 10px; align-items: center; cursor: pointer; }
    input { width: 18px; height: 18px; margin: 0; accent-color: #a2d0ff; }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 28px; }
    button { padding: 10px 16px; min-height: 44px; border: 0; border-radius: 8px; font: inherit; font-weight: 650; cursor: pointer; }
    button:focus-visible, input:focus-visible { outline: 2px solid #a2d0ff; outline-offset: 3px; }
    .deny { background: #344055; color: #fff; }
    .approve { background: #a2d0ff; color: #142338; }
    @media (max-width: 420px) {
      body { padding: 10px; }
      main { padding: 16px; }
      fieldset { margin-top: 14px; }
      .actions { margin-top: 16px; }
    }
  </style>
</head>
<body>
  <main>
    <h1>Connect to Rally Cry</h1>
    <p>${escapeHtml(ssoLabel)} will create a fresh test player for this sign-in. Choose what Rally Cry can receive.</p>
    <form method="post" action="/partner-oauth/approve" autocomplete="off">
      <input type="hidden" name="request" value="${requestId}">
      <fieldset>
        <legend>Required to sign in</legend>
        <div class="required">Demo account ID <small>Required</small></div>
        <p class="detail">Rally Cry uses this ID to recognize your player during this session.</p>
      </fieldset>
      ${scopes.includes("profile") || scopes.includes("email") ? `<fieldset>
        <legend>Optional information</legend>
        <div class="choices">
          ${scopes.includes("profile") ? '<label><input type="checkbox" name="handle" value="on"> Demo username</label><label><input type="checkbox" name="name" value="on"> Demo display name</label>' : ""}
          ${scopes.includes("email") ? '<label><input type="checkbox" name="email" value="on"> Demo email address</label>' : ""}
        </div>
        <p class="detail">These values are generated for the demo. You can leave every box unchecked.</p>
      </fieldset>` : ""}
      <div class="actions">
        <button class="deny" type="submit" name="decision" value="deny">Cancel</button>
        <button class="approve" type="submit" name="decision" value="approve" data-testid="oidc-approve-btn">Allow and sign in</button>
      </div>
    </form>
  </main>
</body>
</html>`
}

export function createOidcRouter(
  issuerBase?: string | (() => string | undefined),
  redirectUri?: () => string | null | undefined,
  options?: {
    runtime: ReturnType<typeof getOidcRuntimeState>
    signingKey: JWK
    createStore: <T extends Timed>(namespace: string) => OidcRecordStore<T>
  },
) {
  const oidc = new Hono()
  const runtime = options?.runtime ?? runtimeState
  const createStore = options?.createStore ?? memoryStore
  const requests = createStore<Authorization>("request")
  const authCodes = createStore<Authorization & { claims: Claims }>("code")
  const accessTokens = createStore<Timed & { claims: Claims }>("token")
  let hostedKeys: ReturnType<typeof createSigningKeys> | undefined

  function getSigningKeys() {
    if (options) return hostedKeys ??= createSigningKeys(options.signingKey)
    return keyPairPromise ??= createSigningKeys()
  }

  oidc.use("*", async (c, next) => {
    await next()
    c.header("Cache-Control", "no-store")
  })

  const resolveIssuerBase = (reqUrl: string, headers: Headers) => {
    const dynamicBase = typeof issuerBase === "function" ? issuerBase() : issuerBase
    if (dynamicBase) return dynamicBase.replace(/\/$/, "")
    const hostHeader = process.env.PUBLIC_ORIGIN
    if (hostHeader) return hostHeader.replace(/\/$/, "")
    const forwardedHost = headers.get("x-forwarded-host")?.split(",")[0]?.trim()
    const forwardedProto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase()
    if (forwardedHost && (forwardedProto === "https" || forwardedProto === "http")) {
      const candidate = `${forwardedProto}://${forwardedHost}`
      if (URL.canParse(candidate)) return new URL(candidate).origin
    }
    return new URL(reqUrl).origin
  }

  oidc.get("/.well-known/openid-configuration", (c) => {
    const base = `${resolveIssuerBase(c.req.url, c.req.raw.headers)}/partner-oauth`
    return c.json({
      issuer: base,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      jwks_uri: `${base}/jwks.json`,
      userinfo_endpoint: `${base}/userinfo`,
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
      scopes_supported: ["openid", "profile", "email"],
      code_challenge_methods_supported: ["S256"],
    })
  })

  oidc.get("/jwks.json", async (c) => {
    const { publicJwk } = await getSigningKeys()
    return c.json({ keys: [publicJwk] })
  })

  oidc.get("/authorize", async (c) => {
    const clientId = c.req.query("client_id")
    const callback = c.req.query("redirect_uri")
    const state = c.req.query("state")
    const nonce = c.req.query("nonce") ?? ""
    const codeChallenge = c.req.query("code_challenge")
    const scopes = c.req.query("scope")?.split(/\s+/) ?? []

    if (
      clientId !== runtime.clientId || !callback || callback !== redirectUri?.() ||
      !state || !codeChallenge || !/^[\w-]{43}$/.test(codeChallenge) || !scopes.includes("openid") ||
      c.req.query("response_type") !== "code" || c.req.query("code_challenge_method") !== "S256"
    ) {
      return c.json({ error: "invalid_request", message: "Invalid OIDC authorization parameters." }, 400)
    }

    const requestId = await remember(requests, {
      clientId, redirectUri: callback, state, nonce, codeChallenge, scopes, expiresAt: Date.now() + 300_000,
    })
    return c.html(renderConsentHtml(requestId, scopes, runtime.ssoLabel))
  })

  oidc.post("/approve", async (c) => {
    const form = await c.req.parseBody()
    const requestId = typeof form.request === "string" ? form.request : ""
    const request = await requests.take(requestId)
    if (!request || request.expiresAt <= Date.now()) {
      return c.json({ error: "invalid_request", message: "Start sign-in again to get a new consent screen." }, 400)
    }

    const target = new URL(request.redirectUri)
    target.searchParams.set("state", request.state)
    if (form.decision !== "approve") {
      target.searchParams.set("error", "access_denied")
      return c.redirect(target.toString(), 303)
    }

    const id = randomBytes(10).toString("hex")
    const claims: Claims = { sub: `demo-${id}` }
    if (request.scopes.includes("profile")) {
      if (form.handle === "on") claims.preferred_username = `demo_${id}`
      if (form.name === "on") claims.name = `Demo Player ${id.slice(0, 6).toUpperCase()}`
    }
    if (request.scopes.includes("email") && form.email === "on") {
      claims.email = `demo-${id}@partner.example`
      claims.email_verified = true
    }

    const code = await remember(authCodes, { ...request, claims, expiresAt: Date.now() + 300_000 })
    target.searchParams.set("code", code)
    return c.redirect(target.toString(), 303)
  })

  oidc.post("/token", async (c) => {
    const rawBody = await c.req.text()
    const body = new URLSearchParams(rawBody)
    const code = body.get("code") ?? ""
    const verifier = body.get("code_verifier") ?? ""
    const redirectUri = body.get("redirect_uri") ?? ""
    const { clientId, clientSecret } = readTokenClientCredentials(c.req.header("authorization"), body)

    const record = await authCodes.take(code)

    if (!record || record.expiresAt < Date.now()) {
      return c.json({ error: "invalid_grant", error_description: "Code is invalid or expired." }, 400)
    }
    if (
      record.redirectUri !== redirectUri ||
      record.clientId !== clientId ||
      !secretEquals(runtime.clientSecret, clientSecret)
    ) {
      return c.json({ error: "invalid_client", error_description: "Client authentication failed." }, 401)
    }

    const expectedChallenge = createHash("sha256").update(verifier).digest("base64url")
    if (expectedChallenge !== record.codeChallenge) {
      return c.json({ error: "invalid_grant", error_description: "PKCE code_verifier mismatch." }, 400)
    }

    const { privateKey, kid } = await getSigningKeys()
    const claims = record.claims
    const issuer = `${resolveIssuerBase(c.req.url, c.req.raw.headers)}/partner-oauth`
    const idToken = await new SignJWT({
      ...claims,
      ...(record.nonce ? { nonce: record.nonce } : {}),
    })
      .setProtectedHeader({ alg: "RS256", kid, typ: "JWT" })
      .setIssuer(issuer)
      .setSubject(claims.sub)
      .setAudience(record.clientId)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(privateKey)

    const accessToken = await remember(accessTokens, { claims, expiresAt: Date.now() + 600_000 })

    return c.json({
      token_type: "Bearer",
      expires_in: 600,
      access_token: accessToken,
      id_token: idToken,
    })
  })

  oidc.get("/userinfo", async (c) => {
    const auth = c.req.header("authorization") ?? ""
    const token = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length) : ""
    const record = await accessTokens.read(token)
    if (!record || record.expiresAt <= Date.now()) {
      return c.json({ error: "invalid_token" }, 401)
    }
    return c.json(record.claims)
  })

  return oidc
}
