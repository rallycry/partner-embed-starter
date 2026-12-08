import { createHash } from "node:crypto"
import { describe, expect, it } from "bun:test"
import {
  buildAdminApiKeysUrl,
  encodeConnectionCode,
  extractTryCloudflareUrl,
  formatEnvFile,
  isEphemeralTunnelOrigin,
  isLocalUrl,
  parseEnvFile,
  resolveBrowserOpenCommand,
} from "../scripts/quickstart"
import { createStarterServer, mergeEmbedOrigins } from "../server/index"
import { isAllowedEmbedOrigin } from "../src/components/CompetitionEmbedFrame"
import { buildTierClaims } from "../server/oidc"
import { decodeConnectionCode, type FetchLike } from "../server/rallycryClient"

describe("Connection code decoding & OIDC tier claims", () => {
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

  it("emits zero PII at Tier 1 and progressive claims at Tiers 2 and 3", () => {
    expect(
      buildTierClaims({
        sub: "partner_usr_01",
        handle: "alex_m14",
        email: "alex@partner.example",
        name: "Alex Morales",
        tier: 1,
      }),
    ).toEqual({ sub: "partner_usr_01" })

    expect(
      buildTierClaims({
        sub: "partner_usr_01",
        handle: "alex_m14",
        email: "alex@partner.example",
        name: "Alex Morales",
        tier: 2,
      }),
    ).toEqual({ sub: "partner_usr_01", preferred_username: "alex_m14" })

    expect(
      buildTierClaims({
        sub: "partner_usr_01",
        handle: "alex_m14",
        email: "alex@partner.example",
        name: "Alex Morales",
        tier: 3,
      }),
    ).toEqual({
      sub: "partner_usr_01",
      preferred_username: "alex_m14",
      name: "Alex Morales",
      email: "alex@partner.example",
      email_verified: true,
    })
  })
})

describe("Starter server real API integration", () => {
  it("connects via rc_connect_ code, registers app connection, lists linked competitions, and mints Tier-1 OIDC tokens", async () => {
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

    const app = createStarterServer({ issuerOrigin: "http://localhost:4300", fetchImpl: stubFetch })
    const connectCode = `rc_connect_${Buffer.from(
      JSON.stringify({
        v: 1,
        apiBase: "https://api.rallycry.test",
        webBase: "https://web.rallycry.test",
        apiKey: "rck_7_secret",
        orgKey: "partner-sandbox",
      }),
    ).toString("base64url")}`

    const connectRes = await app.request("/api/connection", {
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

    const compsRes = await app.request("/api/competitions")
    expect(compsRes.status).toBe(200)
    const comps = (await compsRes.json()) as { items: { id: number; organizationKey: string }[] }
    expect(comps.items[0]).toMatchObject({ id: 501, organizationKey: "usael" })

    const oidcRes = await app.request("/api/oidc/config")
    const oidcState = (await oidcRes.json()) as { clientId: string; activeTier: number }
    expect(oidcState.activeTier).toBe(1)

    const verifier = "v".repeat(48)
    const challenge = createHash("sha256").update(verifier).digest("base64url")
    const authRes = await app.request(
      `/partner-oauth/authorize?client_id=${encodeURIComponent(oidcState.clientId)}&redirect_uri=${encodeURIComponent(
        "https://auth.rallycry.test/auth/callback/sso",
      )}&state=st1&nonce=n1&code_challenge=${challenge}&scope=openid`,
    )
    expect(authRes.status).toBe(200)
    const approveRes = await app.request("/partner-oauth/approve", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        decision: "approve",
        client_id: oidcState.clientId,
        redirect_uri: "https://auth.rallycry.test/auth/callback/sso",
        state: "st1",
        nonce: "n1",
        code_challenge: challenge,
        persona_id: "player-primary",
        tier: "1",
      }).toString(),
    })
    expect(approveRes.status).toBe(302)
    const callbackUrl = new URL(approveRes.headers.get("location") ?? "")
    const code = callbackUrl.searchParams.get("code") ?? ""
    expect(code.length).toBeGreaterThan(10)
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
