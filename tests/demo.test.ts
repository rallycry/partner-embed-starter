import { createHash } from "node:crypto"
import { afterAll, describe, expect, it } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createServer, mergeConfig } from "vite"
import viteConfig from "../vite.config"
import {
  buildAdminApiKeysUrl,
  encodeConnectionCode,
  isLocalUrl,
  resolveBrowserOpenCommand,
} from "../scripts/quickstart"
import { ensureOidcClientSecret, formatEnvFile, parseEnvFile } from "../server/localEnv"
import { isLocalConnectionRequest } from "../server/localConnection"
import { createStarterServer, mergeEmbedOrigins } from "../server/index"
import { extractTryCloudflareUrl, isEphemeralTunnelOrigin } from "../server/tunnel"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { PARTNER_PRESETS } from "../src/shared/presets"
import { CompetitionEmbedFrame, embedTargetOrigin, isAllowedEmbedOrigin } from "../src/components/CompetitionEmbedFrame"
import { decodeJwt } from "jose"
import { getOidcRuntimeState } from "../server/oidc"
import { decodeConnectionCode, type FetchLike } from "../server/rallycryClient"

const testDirectory = mkdtempSync(join(tmpdir(), "partner-starter-"))
const originalSecret = process.env.PARTNER_OIDC_CLIENT_SECRET
process.env.PARTNER_OIDC_CLIENT_SECRET = "test-only-oidc-secret"
afterAll(() => {
  if (originalSecret === undefined) delete process.env.PARTNER_OIDC_CLIENT_SECRET
  else process.env.PARTNER_OIDC_CLIENT_SECRET = originalSecret
  rmSync(testDirectory, { recursive: true, force: true })
})

describe("Connection code decoding", () => {
  it("decodes valid rc_connect_ payloads and rejects malformed tokens", () => {
    const encoded = Buffer.from(
      JSON.stringify({
        v: 1,
        apiBase: "http://localhost:9080/",
        webBase: "http://localhost:4000/",
        apiKey: "rck_1_secret",
        orgKey: "partner-sandbox",
      }),
    ).toString("base64url")
    const decoded = decodeConnectionCode(`  rc_connect_${encoded}  `)
    expect(decoded).toEqual({
      apiBase: "http://localhost:9080",
      webBase: "http://localhost:4000",
      apiKey: "rck_1_secret",
      orgKey: "partner-sandbox",
      inviteUrl: undefined,
    })

    expect(() => decodeConnectionCode("invalid")).toThrow()
  })

})

describe("Starter server real API integration", () => {
  it("connects via rc_connect_ code, registers app connection, lists linked competitions, and honors OIDC consent for a new player on each sign-in", async () => {
    const calls: { url: string; method: string; body?: unknown }[] = []
    const stubFetch: FetchLike = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
      const method = init?.method ?? "GET"
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
      calls.push({ url, method, body })

      if (url === "https://api.rallycry.test/developer/v1/me") {
        return new Response(
          JSON.stringify({
            id: 7,
            name: "Partner Starter",
            organizationId: 10,
            organizationKey: "partner-sandbox",
            organizationName: "Partner Sandbox",
            scopes: ["competitions:read", "app_connection:write"],
            embedOrigins: [],
            linkedOrganizations: [{ id: 2, key: "usael", name: "USAEL" }],
          }),
          { status: 200 },
        )
      }
      if (url === "https://api.rallycry.test/developer/v1/app-connection" && method === "GET") {
        return Response.json({
          organizationId: 10, organizationKey: "partner-sandbox", organizationName: "Partner Sandbox",
          embedOrigins: [], ssoProvider: null,
        })
      }
      if (url === "https://api.rallycry.test/developer/v1/app-connection" && method === "PUT") {
        return new Response(
          JSON.stringify({
            organizationId: 10,
            organizationKey: "partner-sandbox",
            organizationName: "Partner Sandbox",
            embedOrigins: ["http://localhost:4300"],
            ssoProvider: {
              id: 3,
              label: "Partner SSO",
              issuerUrl: "http://localhost:4300/partner-oauth",
              clientId: "partner-demo-client",
              enabled: true,
              allowOpaqueSubject: true,
              tokenAuthMethod: "CLIENT_SECRET_BASIC",
              hasClientSecret: true,
              redirectUri: "https://auth.rallycry.test/auth/callback/sso",
            },
          }),
          { status: 200 },
        )
      }
      if (url.startsWith("https://api.rallycry.test/developer/v1/competitions")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 501,
                name: "Spring Championship",
                state: "IN_PROGRESS",
                organizationKey: "usael",
                organizationName: "USAEL",
              },
            ],
            nextCursor: null,
            total: 1,
          }),
          { status: 200 },
        )
      }
      return new Response("Not found", { status: 404 })
    }

    const app = createStarterServer({ issuerOrigin: "http://localhost:4300", fetchImpl: stubFetch, registrationStatePath: join(testDirectory, "integration.json") })
    const connectCode = `rc_connect_${Buffer.from(
      JSON.stringify({
        v: 1,
        apiBase: "https://api.rallycry.test",
        webBase: "https://web.rallycry.test",
        apiKey: "rck_7_secret",
        orgKey: "partner-sandbox",
      }),
    ).toString("base64url")}`

    using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch })
    const connectRes = await fetch(new URL("/api/connection", server.url), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ connectionCode: connectCode, publicOrigin: "http://localhost:4300" }),
    })
    expect(connectRes.status).toBe(200)
    const status = (await connectRes.json()) as {
      connected: boolean
      orgKey: string
      embedOrigins: string[]
      ssoProvider: { allowOpaqueSubject: boolean }
    }
    expect(status.connected).toBe(true)
    expect(status.orgKey).toBe("partner-sandbox")
    expect(status.embedOrigins).toEqual(["http://localhost:4300"])
    expect(status.ssoProvider.allowOpaqueSubject).toBe(true)
    expect(calls.some((c) => c.method === "PUT" && c.url.endsWith("/app-connection"))).toBe(true)

    const statusRes = await fetch(new URL("/api/connection", server.url))
    expect(statusRes.headers.has("access-control-allow-origin")).toBe(false)
    const statusText = await statusRes.text()
    expect(statusText).not.toContain("rck_7_secret")
    expect(statusText).not.toContain(getOidcRuntimeState().clientSecret)
    expect(JSON.parse(statusText)).toEqual(status)

    const compsRes = await app.request("/api/competitions")
    expect(compsRes.status).toBe(200)
    const comps = (await compsRes.json()) as { items: { id: number; organizationKey: string }[] }
    expect(comps.items[0]).toMatchObject({ id: 501, organizationKey: "usael" })

    const { clientId, clientSecret } = getOidcRuntimeState()
    const redirectUri = "https://auth.rallycry.test/auth/callback/sso"
    const verifier = "v".repeat(48)
    const challenge = createHash("sha256").update(verifier).digest("base64url")
    const authorize = async (scope: string) => {
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        state: "st1",
        nonce: "n1",
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope,
      })
      const response = await app.request(`/partner-oauth/authorize?${params}`)
      expect(response.status).toBe(200)
      const form = await response.text()
      const request = form.match(/name="request" value="([^"]+)"/)?.[1]
      expect(request).toBeDefined()
      return { request: request!, form }
    }
    const submit = (request: string, selections: Record<string, string>) => app.request("/partner-oauth/approve", {
      method: "POST",
      body: new URLSearchParams({ request, ...selections }),
    })
    const exchange = async (approval: Response) => {
      expect(approval.status).toBe(303)
      const callback = new URL(approval.headers.get("location")!)
      expect(callback.searchParams.get("state")).toBe("st1")
      const response = await app.request("/partner-oauth/token", {
        method: "POST",
        body: new URLSearchParams({
          client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri,
          code: callback.searchParams.get("code")!, code_verifier: verifier,
        }),
      })
      expect(response.status).toBe(200)
      const tokens = await response.json() as {id_token: string; access_token: string}
      const { sub, name, email, preferred_username, email_verified, nonce } = decodeJwt(tokens.id_token)
      expect(nonce).toBe("n1")
      const info = await app.request("/partner-oauth/userinfo", {
        headers: { authorization: `Bearer ${tokens.access_token}` },
      })
      expect(await info.json()).toEqual(JSON.parse(JSON.stringify({ sub, name, email, preferred_username, email_verified })))
      return { sub, name, email, preferred_username }
    }
    const [minimal, selected] = await Promise.all([authorize("openid profile email"), authorize("openid profile email")])
    expect(minimal.form.match(/type="checkbox"/g)).toHaveLength(3)
    expect(minimal.form).not.toContain(" checked")
    const first = await exchange(await submit(minimal.request, { decision: "approve" }))
    const second = await exchange(await submit(selected.request, { decision: "approve", email: "on" }))
    expect(first.sub).toBeDefined()
    expect(second.sub).not.toBe(first.sub)
    expect(first.email).toBeUndefined()
    expect(second.email).toMatch(/@partner\.example$/)
    expect(second.preferred_username).toBeUndefined()
    expect(second.name).toBeUndefined()
    expect((await submit(selected.request, { decision: "approve" })).status).toBe(400)

    const restricted = await authorize("openid profile")
    expect(restricted.form).not.toContain('name="email"')
    const third = await exchange(await submit(restricted.request, { decision: "approve", handle: "on", name: "on", email: "on" }))
    expect(third.email).toBeUndefined()
    expect(third.name).toStartWith("Demo Player")
    expect(third.preferred_username).toStartWith("demo_")
    const denied = await submit((await authorize("openid")).request, { decision: "deny" })
    expect(new URL(denied.headers.get("location")!).searchParams.get("error")).toBe("access_denied")
  })

  it("persists a registration fingerprint, updates only changed settings, and replaces ephemeral issuers explicitly", async () => {
    const statePath = join(testDirectory, "registration.json")
    const puts: Record<string, unknown>[] = []
    let embedOrigins: string[] = []
    let ssoProvider: import("../src/shared/types").AppConnectionSsoStatus | null = null
    let remoteClientId: string | undefined
    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input)
      const organization = { organizationId: 10, organizationKey: "partner-sandbox", organizationName: "Sandbox" }
      if (url.endsWith("/me")) {
        return Response.json({ ...organization, scopes: ["app_connection:write"], embedOrigins, linkedOrganizations: [] })
      }
      if (!url.endsWith("/app-connection")) throw new Error("Unexpected API call")
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body))
        puts.push(body)
        if (body.ssoProvider && ssoProvider && body.ssoProvider.issuerUrl !== ssoProvider.issuerUrl && !body.replaceIssuer) {
          return Response.json({ error: { code: "issuer_change_orphans_players", message: "Issuer change would orphan players." } }, { status: 409 })
        }
        if (body.embedOrigins) embedOrigins = body.embedOrigins
        if (body.ssoProvider) {
          const { clientSecret, ...provider } = body.ssoProvider
          ssoProvider = { ...provider, id: 3, hasClientSecret: Boolean(clientSecret), allowOpaqueSubject: true, redirectUri: "https://auth.example/callback" }
          remoteClientId = undefined
        }
      }
      return Response.json({ ...organization, embedOrigins, ssoProvider: ssoProvider && remoteClientId ? { ...ssoProvider, clientId: remoteClientId } : ssoProvider })
    }
    const connect = async (publicOrigin: string, registrationStatePath = statePath) => {
      const app = createStarterServer({ fetchImpl, registrationStatePath })
      using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch })
      const res = await fetch(new URL("/api/connection", server.url), {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ apiBase: "https://api.example", webBase: "https://web.example", apiKey: "rck_test", publicOrigin }),
      })
      expect(res.status).toBe(200)
      return await res.json()
    }
    const first = "https://first.trycloudflare.com"
    const second = "https://second.trycloudflare.com"
    expect((await connect(first)).registrationError).toBeNull()
    expect(puts).toHaveLength(1)
    expect(puts[0]).not.toHaveProperty("replaceIssuer")
    expect(readFileSync(statePath, "utf8")).not.toContain(getOidcRuntimeState().clientSecret)
    expect((await connect(first)).registrationError).toBeNull()
    expect(puts).toHaveLength(1)

    embedOrigins = []
    expect((await connect(first)).registrationError).toBeNull()
    expect(puts[1]).toEqual({ embedOrigins: [first] })

    const previousSecret = process.env.PARTNER_OIDC_CLIENT_SECRET
    try {
      process.env.PARTNER_OIDC_CLIENT_SECRET = "changed-test-secret"
      expect((await connect(first)).registrationError).toBeNull()
      expect(puts[2]).toMatchObject({ ssoProvider: { clientSecret: "changed-test-secret" } })
      expect((await connect(first)).registrationError).toBeNull()
      expect(puts).toHaveLength(3)
      expect((await connect(second)).registrationError).toBeNull()
      expect(puts[3]).toMatchObject({ replaceIssuer: true, ssoProvider: { issuerUrl: `${second}/partner-oauth` } })
      const rejected = await connect("https://portal.example")
      expect(rejected.registrationError).toContain("issuer_change_orphans_players")
      expect(puts).toHaveLength(5)
      expect(puts[4]).not.toHaveProperty("replaceIssuer")
      expect((await connect(second)).registrationError).toBeNull()
      expect(puts).toHaveLength(5)
      remoteClientId = "another-client"
      expect((await connect(second)).registrationError).toBeNull()
      expect(puts).toHaveLength(6)
      expect(puts[5]).toMatchObject({ ssoProvider: { clientId: getOidcRuntimeState().clientId } })
      expect(puts[5]).not.toHaveProperty("replaceIssuer")

      const borrowedOrigin = "https://new-checkout.trycloudflare.com"
      const freshState = join(testDirectory, "new-checkout-registration.json")
      expect(await connect(borrowedOrigin, freshState)).toMatchObject({
        registrationError: null,
        embedOrigins: [second, borrowedOrigin],
        ssoProvider: { issuerUrl: `${second}/partner-oauth` },
      })
      expect(puts).toHaveLength(7)
      expect(puts[6]).toEqual({ embedOrigins: [second, borrowedOrigin] })
      expect((await connect(borrowedOrigin, freshState)).registrationError).toBeNull()
      expect(puts).toHaveLength(7)
    } finally {
      process.env.PARTNER_OIDC_CLIENT_SECRET = previousSecret
    }
  })

  it("allows only direct loopback connection changes", async () => {
    const app = createStarterServer({ fetchImpl: async () => { throw new Error("Unexpected API call") } })
    using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch })
    const url = new URL("/api/connection", server.url)
    for (const method of ["POST", "DELETE"]) {
      for (const [name, value] of [
        ["cf-connecting-ip", "203.0.113.1"],
        ["x-forwarded-for", "203.0.113.1"],
        ["forwarded", "for=203.0.113.1"],
        ["x-forwarded-host", "demo.ngrok-free.app"],
        ["origin", "https://other.example"],
      ] as const) {
        const res = await fetch(url, { method, headers: { [name]: value } })
        expect(res.status).toBe(403)
        expect(res.headers.has("access-control-allow-origin")).toBe(false)
      }
      expect((await app.request("/api/connection", { method })).status).toBe(403)
    }
    const localHeaders = new Headers({ host: "localhost:4300", origin: "http://localhost:4300" })
    expect(isLocalConnectionRequest("192.0.2.1", localHeaders)).toBe(false)
    expect(isLocalConnectionRequest("::1", localHeaders)).toBe(true)
    expect(isLocalConnectionRequest("127.0.0.1", new Headers({ host: "demo.trycloudflare.com" }))).toBe(false)
    expect((await fetch(url, { method: "POST" })).status).toBe(400)
    expect((await fetch(url, { method: "DELETE" })).status).toBe(200)
  })

  it("preserves the local mutation policy through the Vite proxy", async () => {
    const app = createStarterServer({ fetchImpl: async () => { throw new Error("Unexpected API call") } })
    using backend = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch })
    const vite = await createServer(mergeConfig(viteConfig, {
      configFile: false,
      optimizeDeps: { noDiscovery: true, include: [] },
      server: {
        host: "127.0.0.1",
        port: 0,
        hmr: false,
        proxy: { "/api": { target: backend.url.origin } },
      },
    }))
    try {
      await vite.listen()
      const address = vite.httpServer?.address()
      if (!address || typeof address === "string") throw new Error("Vite did not bind a TCP port")
      const url = `http://127.0.0.1:${address.port}/api/connection`
      expect((await fetch(url, { method: "POST", headers: { origin: new URL(url).origin } })).status).toBe(400)
      expect((await fetch(url, { method: "DELETE" })).status).toBe(200)
      for (const method of ["POST", "DELETE"]) {
        expect((await fetch(url, { method, headers: { "cf-connecting-ip": "203.0.113.1" } })).status).toBe(403)
        expect((await fetch(url, { method, headers: { "x-forwarded-for": "203.0.113.1" } })).status).toBe(403)
      }
      expect((await fetch(url, { headers: { "x-forwarded-for": "203.0.113.1" } })).status).toBe(200)
    } finally {
      await vite.close()
    }
  })

  it("resolves forwarded tunnel issuer origin dynamically from headers and active connections", async () => {
    const app = createStarterServer({ fetchImpl: async () => new Response("Not found", { status: 404 }) })
    const res = await app.request("/partner-oauth/.well-known/openid-configuration", {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "tunnel-demo.trycloudflare.com",
      },
    })
    expect(res.status).toBe(200)
    const doc = (await res.json()) as { issuer: string; jwks_uri: string }
    expect(doc.issuer).toBe("https://tunnel-demo.trycloudflare.com/partner-oauth")
    expect(doc.jwks_uri).toBe("https://tunnel-demo.trycloudflare.com/partner-oauth/jwks.json")
  })
})

describe("Quickstart CLI helpers", () => {
  it("creates and reuses a private OIDC secret without changing saved settings", () => {
    const path = join(testDirectory, ".env.local")
    writeFileSync(path, "RC_CONNECT_CODE=example\n")
    const secret = ensureOidcClientSecret(path, "")
    expect(secret).toMatch(/^[\w-]{32}$/)
    expect(ensureOidcClientSecret(path, "")).toBe(secret)
    expect(parseEnvFile(readFileSync(path, "utf8"))).toEqual({
      RC_CONNECT_CODE: "example",
      PARTNER_OIDC_CLIENT_SECRET: secret,
    })
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it("round-trips env files and encoded rc_connect_ payloads", () => {
    const serialized = formatEnvFile({
      RC_CONNECT_CODE: encodeConnectionCode({
        apiBase: "https://api.dev.rallycry.gg/",
        webBase: "https://dev.rallycry.gg/",
        apiKey: "rck_9_demo",
        orgKey: "partner-sandbox",
      }),
      PUBLIC_ORIGIN: "https://tunnel.example.com",
      EMPTY_KEY: undefined,
    })

    const parsed = parseEnvFile(`# comment line\n${serialized}\nQUOTED="value"\n`)
    expect(parsed.PUBLIC_ORIGIN).toBe("https://tunnel.example.com")
    expect(parsed.QUOTED).toBe("value")
    expect(parsed.EMPTY_KEY).toBeUndefined()

    const decoded = decodeConnectionCode(parsed.RC_CONNECT_CODE ?? "")
    expect(decoded).toEqual({
      apiBase: "https://api.dev.rallycry.gg",
      webBase: "https://dev.rallycry.gg",
      apiKey: "rck_9_demo",
      orgKey: "partner-sandbox",
      inviteUrl: undefined,
    })
  })

  it("detects local origins, admin URLs, and platform browser launchers", () => {
    expect(isLocalUrl("http://localhost:9080")).toBe(true)
    expect(isLocalUrl("http://127.0.0.1:4000")).toBe(true)
    expect(isLocalUrl("https://api.dev.rallycry.gg")).toBe(false)

    expect(buildAdminApiKeysUrl("https://dev.rallycry.gg/", "partner-sandbox")).toBe(
      "https://dev.rallycry.gg/partner-sandbox/administration",
    )
    expect(buildAdminApiKeysUrl("https://dev.rallycry.gg/")).toBe("https://dev.rallycry.gg")

    expect(resolveBrowserOpenCommand("http://localhost:4300", "darwin")).toEqual([
      "open",
      "http://localhost:4300",
    ])
    expect(resolveBrowserOpenCommand("http://localhost:4300", "linux")).toEqual([
      "xdg-open",
      "http://localhost:4300",
    ])
    expect(resolveBrowserOpenCommand("http://localhost:4300", "win32")).toEqual([
      "cmd",
      "/c",
      "start",
      "",
      "http://localhost:4300",
    ])
  })

  it("extracts trycloudflare tunnel URLs, detects ephemeral origins, and caps merged embedOrigins", () => {
    expect(
      extractTryCloudflareUrl(
        "2026-12-08T19:00:00Z INF +--- https://Example-Slug-123.trycloudflare.com ---+",
      ),
    ).toBe("https://example-slug-123.trycloudflare.com")
    expect(extractTryCloudflareUrl("no tunnel url here")).toBeNull()

    expect(isEphemeralTunnelOrigin("https://abc.trycloudflare.com")).toBe(true)
    expect(isEphemeralTunnelOrigin("https://demo.ngrok-free.app")).toBe(true)
    expect(isEphemeralTunnelOrigin("https://portal.partner.example")).toBe(false)

    const merged = mergeEmbedOrigins(
      [
        "https://portal.partner.example",
        "https://old-1.trycloudflare.com",
        "https://old-2.trycloudflare.com",
        "https://app-1.partner.example",
        "https://app-2.partner.example",
        "https://app-3.partner.example",
        "https://app-4.partner.example",
        "https://app-5.partner.example",
        "https://app-6.partner.example",
        "https://app-7.partner.example",
        "https://app-8.partner.example",
        "https://app-9.partner.example",
      ],
      "https://new-tunnel.trycloudflare.com",
    )
    expect(merged.length).toBe(10)
    expect(merged).not.toContain("https://old-1.trycloudflare.com")
    expect(merged).not.toContain("https://old-2.trycloudflare.com")
    expect(merged[merged.length - 1]).toBe("https://new-tunnel.trycloudflare.com")

    expect(isAllowedEmbedOrigin("https://dev.rallycry.gg", "https://dev.rallycry.gg")).toBe(true)
    expect(isAllowedEmbedOrigin("https://ecac.dev.rallycry.gg", "https://dev.rallycry.gg")).toBe(true)
    expect(isAllowedEmbedOrigin("https://evil.example", "https://dev.rallycry.gg")).toBe(false)
    expect(isAllowedEmbedOrigin("https://dev.rallycry.gg.evil.example", "https://dev.rallycry.gg")).toBe(false)
    expect(isAllowedEmbedOrigin("http://ecac.dev.rallycry.gg", "https://dev.rallycry.gg")).toBe(false)
  })
})

describe("Competition embed origin validation", () => {
  it("renders an error and no iframe for invalid or non-HTTP origins", () => {
    const renderFrame = (webBase: string) => renderToStaticMarkup(createElement(CompetitionEmbedFrame, {
      competition: { id: 501, name: "Championship", state: "IN_PROGRESS", organizationKey: "sandbox", organizationName: "Sandbox" },
      webBase, sandboxOrgKey: "sandbox", ssoLabel: "Partner SSO", theme: PARTNER_PRESETS[0]!.theme,
      hidden: false, authenticated: false, sessionActionsTarget: null,
      onIframeMessage: () => { throw new Error("Unexpected postMessage") },
      onEmbedSrcChange: () => {}, onReadyStateChange: () => {},
    }))
    for (const base of ["", "not a URL", "file:///tmp/example", "data:text/html,example", "ftp://example.com", "https://user:password@example.com", "https://example.com/?query=value"]) {
      expect(embedTargetOrigin(base)).toBeNull()
      expect(isAllowedEmbedOrigin("https://example.com", base)).toBe(false)
      const html = renderFrame(base)
      expect(html).toContain("Invalid Rally Cry web base")
      expect(html).not.toContain("<iframe")
    }
    expect(embedTargetOrigin("https://web.example:8443/")).toBe("https://web.example:8443")
    expect(embedTargetOrigin("http://localhost:4000")).toBe("http://localhost:4000")
    expect(renderFrame("https://web.example")).toContain("<iframe")
  })
})
