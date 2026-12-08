import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { Hono } from "hono"
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from "jose"
import { PARTNER_PERSONAS } from "../src/shared/presets"
import type { DataTier, LastJwtSnapshot, PartnerPersona, PersonaId } from "../src/shared/types"

interface AuthCodeRecord {
  sub: string
  handle: string
  email: string
  name: string
  clientId: string
  redirectUri: string
  codeChallenge: string
  nonce: string
  tier: DataTier
  expiresAt: number
}

interface AccessTokenRecord {
  sub: string
  handle: string
  email: string
  name: string
  tier: DataTier
}

export interface PartnerOidcRuntimeState {
  clientId: string
  clientSecret: string
  ssoLabel: string
  activeTier: DataTier
  activePersonaId: PersonaId
}

let keyPairPromise: Promise<{ privateKey: CryptoKey; publicJwk: JWK; kid: string }> | null = null
const authCodes = new Map<string, AuthCodeRecord>()
const accessTokens = new Map<string, AccessTokenRecord>()
let lastIssuedJwt: LastJwtSnapshot | null = null

const runtimeState: PartnerOidcRuntimeState = {
  clientId: process.env.PARTNER_OIDC_CLIENT_ID ?? "partner-demo-client",
  clientSecret: process.env.PARTNER_OIDC_CLIENT_SECRET ?? randomBytes(24).toString("base64url"),
  ssoLabel: process.env.PARTNER_SSO_LABEL ?? "Partner SSO",
  activeTier: 1,
  activePersonaId: "player-primary",
}

async function getSigningKeys() {
  if (!keyPairPromise) {
    keyPairPromise = (async () => {
      const pair = await generateKeyPair("RS256", { extractable: true })
      const jwk = await exportJWK(pair.publicKey)
      const kid = `partner-${createHash("sha256").update(JSON.stringify(jwk)).digest("hex").slice(0, 12)}`
      return {
        privateKey: pair.privateKey,
        kid,
        publicJwk: { ...jwk, kid, alg: "RS256", use: "sig" },
      }
    })()
  }
  return keyPairPromise
}

export function getOidcRuntimeState(): PartnerOidcRuntimeState {
  return { ...runtimeState }
}

export function updateOidcRuntimeState(patch: Partial<Pick<PartnerOidcRuntimeState, "activeTier" | "activePersonaId" | "ssoLabel">>): PartnerOidcRuntimeState {
  if (patch.activeTier === 1 || patch.activeTier === 2 || patch.activeTier === 3) {
    runtimeState.activeTier = patch.activeTier
  }
  if (patch.activePersonaId && PARTNER_PERSONAS.some((p) => p.id === patch.activePersonaId)) {
    runtimeState.activePersonaId = patch.activePersonaId
  }
  if (typeof patch.ssoLabel === "string" && patch.ssoLabel.trim().length > 0) {
    runtimeState.ssoLabel = patch.ssoLabel.trim().slice(0, 60)
  }
  return getOidcRuntimeState()
}

export function getActivePersona(): PartnerPersona {
  return PARTNER_PERSONAS.find((p) => p.id === runtimeState.activePersonaId) ?? PARTNER_PERSONAS[0]!
}

export function getLastIssuedJwt(): LastJwtSnapshot | null {
  return lastIssuedJwt
}

export function resetLastIssuedJwt(): void {
  lastIssuedJwt = null
}

export function buildTierClaims(input: {
  sub: string
  handle: string | null
  email: string | null
  name: string | null
  tier: DataTier
}): Record<string, unknown> {
  const claims: Record<string, unknown> = { sub: input.sub }
  if (input.tier >= 2 && input.handle) {
    claims.preferred_username = input.handle
  }
  if (input.tier >= 3) {
    if (input.name) claims.name = input.name
    if (input.email) {
      claims.email = input.email
      claims.email_verified = true
    }
  }
  return claims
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

function renderConsentHtml(params: {
  clientId: string
  redirectUri: string
  state: string
  nonce: string
  codeChallenge: string
  persona: PartnerPersona
  tier: DataTier
}): string {
  const claims = buildTierClaims({
    sub: params.persona.sub,
    handle: params.persona.handle,
    email: params.persona.email,
    name: params.persona.name,
    tier: params.tier,
  })
  const claimsJson = JSON.stringify(claims, null, 2)
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Authorize Partner Account Link</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Inter, system-ui, -apple-system, sans-serif; background: #0b1120; color: #f1f5f9; display: grid; place-items: center; min-height: 100vh; padding: 20px; }
    .panel { width: 100%; max-width: 440px; background: #141c2f; border-radius: 14px; padding: 24px; }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0 0 14px; color: #94a3b8; font-size: 13px; line-height: 1.5; }
    .meta { background: #1c2740; border-radius: 10px; padding: 12px 14px; font-size: 13px; margin-bottom: 12px; display: grid; gap: 6px; }
    .meta-row { display: flex; justify-content: space-between; gap: 12px; }
    .meta-row span { color: #94a3b8; }
    pre { margin: 0 0 16px; background: #090e1a; padding: 12px; border-radius: 10px; font-size: 12px; color: #38bdf8; overflow: auto; }
    .actions { display: flex; gap: 10px; justify-content: flex-end; }
    button { border: 0; border-radius: 9px; padding: 10px 16px; font-weight: 600; font-size: 13px; cursor: pointer; }
    .deny { background: #1e293b; color: #cbd5e1; }
    .approve { background: #2563eb; color: #ffffff; }
  </style>
</head>
<body>
  <main class="panel">
    <h1>Continue with ${escapeHtml(runtimeState.ssoLabel)}</h1>
    <p>Authorizing Rally Cry to authenticate this session using Privacy Tier ${String(params.tier)} claims.</p>
    <div class="meta">
      <div class="meta-row"><span>Persona</span><strong>${escapeHtml(params.persona.label)}</strong></div>
      <div class="meta-row"><span>Email sent</span><strong>${params.tier >= 3 ? "Yes" : "None"}</strong></div>
    </div>
    <pre data-testid="oidc-claims-json">${escapeHtml(claimsJson)}</pre>
    <form method="post" action="/partner-oauth/approve">
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="nonce" value="${escapeHtml(params.nonce)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="persona_id" value="${escapeHtml(params.persona.id)}" />
      <input type="hidden" name="tier" value="${String(params.tier)}" />
      <div class="actions">
        <button class="deny" type="submit" name="decision" value="deny">Cancel</button>
        <button class="approve" type="submit" name="decision" value="approve" data-testid="oidc-approve-btn">Authorize Link</button>
      </div>
    </form>
  </main>
</body>
</html>`
}

export function createOidcRouter(issuerBase?: string | (() => string | undefined)) {
  const oidc = new Hono()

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

  oidc.get("/authorize", (c) => {
    const clientId = c.req.query("client_id") ?? ""
    const redirectUri = c.req.query("redirect_uri") ?? ""
    const state = c.req.query("state") ?? ""
    const nonce = c.req.query("nonce") ?? ""
    const codeChallenge = c.req.query("code_challenge") ?? ""
    const scope = c.req.query("scope") ?? "openid"

    const scopeTier: DataTier = scope.includes("email") ? 3 : scope.includes("profile") ? 2 : 1
    const tier = Math.min(runtimeState.activeTier, scopeTier) as DataTier
    const persona = getActivePersona()

    if (!redirectUri || !state || !codeChallenge || clientId !== runtimeState.clientId) {
      return c.json({ error: "invalid_request", message: "Invalid OIDC authorization parameters." }, 400)
    }

    return c.html(
      renderConsentHtml({
        clientId,
        redirectUri,
        state,
        nonce,
        codeChallenge,
        persona,
        tier,
      }),
    )
  })

  oidc.post("/approve", async (c) => {
    const form = await c.req.parseBody()
    const decision = String(form.decision ?? "deny")
    const redirectUri = String(form.redirect_uri ?? "")
    const state = String(form.state ?? "")

    if (!redirectUri) {
      return c.json({ error: "invalid_request" }, 400)
    }

    const target = new URL(redirectUri)
    if (decision !== "approve") {
      target.searchParams.set("error", "access_denied")
      target.searchParams.set("state", state)
      return c.redirect(target.toString(), 302)
    }

    const personaId = String(form.persona_id ?? runtimeState.activePersonaId) as PersonaId
    const persona = PARTNER_PERSONAS.find((p) => p.id === personaId) ?? getActivePersona()
    const tier = Math.min(3, Math.max(1, Number(form.tier ?? String(runtimeState.activeTier)))) as DataTier
    const code = randomBytes(24).toString("base64url")

    authCodes.set(code, {
      sub: persona.sub,
      handle: persona.handle,
      email: persona.email,
      name: persona.name,
      clientId: String(form.client_id ?? runtimeState.clientId),
      redirectUri,
      codeChallenge: String(form.code_challenge ?? ""),
      nonce: String(form.nonce ?? ""),
      tier,
      expiresAt: Date.now() + 300_000,
    })

    target.searchParams.set("code", code)
    target.searchParams.set("state", state)
    return c.redirect(target.toString(), 302)
  })

  oidc.post("/token", async (c) => {
    const rawBody = await c.req.text()
    const body = new URLSearchParams(rawBody)
    const code = body.get("code") ?? ""
    const verifier = body.get("code_verifier") ?? ""
    const redirectUri = body.get("redirect_uri") ?? ""
    const { clientId, clientSecret } = readTokenClientCredentials(c.req.header("authorization"), body)

    const record = authCodes.get(code)
    authCodes.delete(code)

    if (!record || record.expiresAt < Date.now()) {
      return c.json({ error: "invalid_grant", error_description: "Code is invalid or expired." }, 400)
    }
    if (
      record.redirectUri !== redirectUri ||
      record.clientId !== clientId ||
      !secretEquals(runtimeState.clientSecret, clientSecret)
    ) {
      return c.json({ error: "invalid_client", error_description: "Client authentication failed." }, 401)
    }

    const expectedChallenge = createHash("sha256").update(verifier).digest("base64url")
    if (expectedChallenge !== record.codeChallenge) {
      return c.json({ error: "invalid_grant", error_description: "PKCE code_verifier mismatch." }, 400)
    }

    const { privateKey, kid } = await getSigningKeys()
    const claims = buildTierClaims({
      sub: record.sub,
      handle: record.handle,
      email: record.email,
      name: record.name,
      tier: record.tier,
    })
    const issuer = `${resolveIssuerBase(c.req.url, c.req.raw.headers)}/partner-oauth`
    const idToken = await new SignJWT({
      ...claims,
      ...(record.nonce ? { nonce: record.nonce } : {}),
    })
      .setProtectedHeader({ alg: "RS256", kid, typ: "JWT" })
      .setIssuer(issuer)
      .setSubject(record.sub)
      .setAudience(record.clientId)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(privateKey)

    const accessToken = randomBytes(24).toString("base64url")
    accessTokens.set(accessToken, {
      sub: record.sub,
      handle: record.handle,
      email: record.email,
      name: record.name,
      tier: record.tier,
    })

    const [headerB64, payloadB64] = idToken.split(".")
    lastIssuedJwt = {
      header: JSON.parse(Buffer.from(headerB64 ?? "", "base64url").toString("utf8")) as Record<string, unknown>,
      payload: JSON.parse(Buffer.from(payloadB64 ?? "", "base64url").toString("utf8")) as Record<string, unknown>,
      raw: idToken,
      issuedAt: new Date().toISOString(),
    }

    return c.json({
      token_type: "Bearer",
      expires_in: 600,
      access_token: accessToken,
      id_token: idToken,
    })
  })

  oidc.get("/userinfo", (c) => {
    const auth = c.req.header("authorization") ?? ""
    const token = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length) : ""
    const record = accessTokens.get(token)
    if (!record) {
      return c.json({ error: "invalid_token" }, 401)
    }
    return c.json(
      buildTierClaims({
        sub: record.sub,
        handle: record.handle,
        email: record.email,
        name: record.name,
        tier: record.tier,
      }),
    )
  })

  return oidc
}
