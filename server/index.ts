import { Hono } from "hono"
import { cors } from "hono/cors"
import { serveStatic } from "hono/bun"
import { z } from "zod"
import { PARTNER_PERSONAS } from "../src/shared/presets"
import type { AppConnectionSsoStatus, ConnectionStatus, LinkedOrganization } from "../src/shared/types"
import {
  createOidcRouter,
  getLastIssuedJwt,
  getOidcRuntimeState,
  resetLastIssuedJwt,
  updateOidcRuntimeState,
} from "./oidc"
import { decodeConnectionCode, RallyCryApiError, RallyCryPartnerClient, type FetchLike } from "./rallycryClient"

import { extractTryCloudflareUrl, isEphemeralTunnelOrigin } from "../scripts/quickstart"

const PORT = Number(process.env.PORT ?? (process.env.NODE_ENV === "production" ? "4300" : "4301"))
const MAX_EMBED_ORIGINS = 10

function tunnelProviderKind(origin: string): "trycloudflare" | "ngrok" | null {
  try {
    const host = new URL(origin).hostname.toLowerCase()
    if (host.endsWith(".trycloudflare.com")) return "trycloudflare"
    if (host.endsWith(".ngrok-free.app") || host.endsWith(".ngrok.io")) return "ngrok"
    return null
  } catch {
    return null
  }
}

export function mergeEmbedOrigins(existing: readonly string[], nextOrigin: string): string[] {
  const normalizedNext = nextOrigin.replace(/\/+$/, "")
  const nextProvider = isEphemeralTunnelOrigin(normalizedNext) ? tunnelProviderKind(normalizedNext) : null
  const kept: string[] = []
  for (const entry of existing) {
    const clean = entry.replace(/\/+$/, "")
    if (!clean || clean === normalizedNext) continue
    if (nextProvider !== null && tunnelProviderKind(clean) === nextProvider) continue
    if (!kept.includes(clean)) kept.push(clean)
  }
  const combined = [...kept, normalizedNext]
  return combined.length > MAX_EMBED_ORIGINS
    ? combined.slice(combined.length - MAX_EMBED_ORIGINS)
    : combined
}

export { extractTryCloudflareUrl, isEphemeralTunnelOrigin }

interface StoredConnection {
  apiBase: string
  webBase: string
  apiKey: string
  orgKey: string | null
  orgName: string | null
  inviteUrl: string | null
  scopes: string[]
  embedOrigins: string[]
  linkedOrganizations: LinkedOrganization[]
  ssoProvider: AppConnectionSsoStatus | null
  registrationError: string | null
}

const ConnectInputSchema = z.union([
  z.object({
    connectionCode: z.string().min(1),
    publicOrigin: z.string().url().optional(),
  }),
  z.object({
    apiBase: z.string().url(),
    webBase: z.string().url(),
    apiKey: z.string().min(1),
    orgKey: z.string().min(1).optional(),
    inviteUrl: z.string().url().optional(),
    publicOrigin: z.string().url().optional(),
  }),
])

const OidcConfigInputSchema = z.object({
  activeTier: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  activePersonaId: z.enum(["player-primary", "player-alt", "captain", "spectator"]).optional(),
  ssoLabel: z.string().min(1).max(60).optional(),
})

function requestPublicOrigin(reqUrl: string, override?: string): string {
  if (override) return override.replace(/\/+$/, "")
  const envOrigin = process.env.PUBLIC_ORIGIN
  if (envOrigin) return envOrigin.replace(/\/+$/, "")
  return new URL(reqUrl).origin
}

function buildStatus(connection: StoredConnection | null): ConnectionStatus {
  const oidc = getOidcRuntimeState()
  return {
    connected: connection !== null,
    apiBase: connection?.apiBase ?? "",
    webBase: connection?.webBase ?? "",
    orgKey: connection?.orgKey ?? null,
    orgName: connection?.orgName ?? null,
    inviteUrl: connection?.inviteUrl ?? null,
    scopes: connection?.scopes ?? [],
    embedOrigins: connection?.embedOrigins ?? [],
    linkedOrganizations: connection?.linkedOrganizations ?? [],
    ssoProvider: connection?.ssoProvider ?? null,
    registrationError: connection?.registrationError ?? null,
    activeTier: oidc.activeTier,
    activePersonaId: oidc.activePersonaId,
    personas: PARTNER_PERSONAS,
    ssoLabel: oidc.ssoLabel,
  }
}

export function createStarterServer(options?: {
  issuerOrigin?: string
  fetchImpl?: FetchLike
}) {
  const app = new Hono()
  let activeConnection: StoredConnection | null = null
  let activePublicOrigin: string | null = null
  let startupConnectPromise: Promise<unknown> | null = null

  async function applyConnection(params: {
    apiBase: string
    webBase: string
    apiKey: string
    orgKey?: string
    inviteUrl?: string
    publicOrigin: string
  }): Promise<StoredConnection> {
    const client = new RallyCryPartnerClient(params.apiBase, params.apiKey, options?.fetchImpl)
    const me = await client.getMe()
    const oidc = getOidcRuntimeState()
    activePublicOrigin = params.publicOrigin.replace(/\/+$/, "")

    let embedOrigins = me.embedOrigins
    let ssoProvider: AppConnectionSsoStatus | null = null
    let registrationError: string | null = null

    if (me.scopes.includes("app_connection:write")) {
      try {
        const mergedOrigins = mergeEmbedOrigins(me.embedOrigins, activePublicOrigin)
        const registered = await client.updateAppConnection({
          embedOrigins: mergedOrigins,
          ssoProvider: {
            label: oidc.ssoLabel,
            issuerUrl: `${activePublicOrigin}/partner-oauth`,
            clientId: oidc.clientId,
            clientSecret: oidc.clientSecret,
            enabled: true,
            tokenAuthMethod: "CLIENT_SECRET_BASIC",
          },
        })
        embedOrigins = registered.embedOrigins
        ssoProvider = registered.ssoProvider
      } catch (err) {
        registrationError = err instanceof Error ? err.message : "Failed to register app connection."
      }
    } else {
      registrationError = "API key lacks app_connection:write; register embed origins and SSO manually."
    }

    activeConnection = {
      apiBase: params.apiBase.replace(/\/+$/, ""),
      webBase: params.webBase.replace(/\/+$/, ""),
      apiKey: params.apiKey,
      orgKey: me.organizationKey ?? params.orgKey ?? null,
      orgName: me.organizationName ?? null,
      inviteUrl: params.inviteUrl ?? null,
      scopes: me.scopes,
      embedOrigins,
      linkedOrganizations: me.linkedOrganizations,
      ssoProvider,
      registrationError,
    }
    return activeConnection
  }

  if (!options?.fetchImpl) {
    const envConnectCode = process.env.RC_CONNECT_CODE?.trim()
    const envApiBase = process.env.RC_API_BASE?.trim()
    const envWebBase = process.env.RC_WEB_BASE?.trim()
    const envApiKey = process.env.RC_API_KEY?.trim()
    const envOrgKey = process.env.RC_ORG_KEY?.trim() || undefined
    const envInviteUrl = process.env.RC_INVITE_URL?.trim() || undefined
    const defaultOrigin =
      options?.issuerOrigin ?? (process.env.NODE_ENV === "production" ? `http://localhost:${String(PORT)}` : "http://localhost:4300")
    const publicOrigin = requestPublicOrigin(defaultOrigin)

    try {
      const initialConfig = envConnectCode
        ? decodeConnectionCode(envConnectCode)
        : envApiBase && envWebBase && envApiKey
          ? {
              apiBase: envApiBase.replace(/\/+$/, ""),
              webBase: envWebBase.replace(/\/+$/, ""),
              apiKey: envApiKey,
              orgKey: envOrgKey,
              inviteUrl: envInviteUrl,
            }
          : null
      if (initialConfig) {
        startupConnectPromise = applyConnection({ ...initialConfig, publicOrigin })
          .catch(() => undefined)
          .finally(() => {
            startupConnectPromise = null
          })
      }
    } catch {
      void 0
    }
  }

  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization"],
    }),
  )

  app.get("/health", (c) => c.json({ ok: true }))
  app.route("/partner-oauth", createOidcRouter(() => options?.issuerOrigin ?? activePublicOrigin ?? undefined))

  app.get("/api/connection", async (c) => {
    if (startupConnectPromise) await startupConnectPromise
    return c.json(buildStatus(activeConnection))
  })

  app.post("/api/connection", async (c) => {
    const raw = await c.req.json().catch(() => null)
    const parsed = ConnectInputSchema.safeParse(raw)
    if (!parsed.success) {
      return c.json({ error: "Provide either connectionCode or { apiBase, webBase, apiKey }." }, 400)
    }
    try {
      const publicOrigin = requestPublicOrigin(c.req.url, parsed.data.publicOrigin)
      const decoded =
        "connectionCode" in parsed.data
          ? decodeConnectionCode(parsed.data.connectionCode)
          : parsed.data
      const conn = await applyConnection({ ...decoded, publicOrigin })
      return c.json(buildStatus(conn))
    } catch (err) {
      if (err instanceof RallyCryApiError) {
        return c.json({ error: err.message, code: err.code }, err.status === 401 ? 401 : 400)
      }
      return c.json({ error: err instanceof Error ? err.message : "Failed to connect." }, 400)
    }
  })

  app.delete("/api/connection", (c) => {
    activeConnection = null
    resetLastIssuedJwt()
    return c.json(buildStatus(null))
  })

  app.get("/api/competitions", async (c) => {
    if (startupConnectPromise) await startupConnectPromise
    if (!activeConnection) {
      return c.json({ error: "Not connected. Paste an rc_connect_ code first." }, 409)
    }
    try {
      const client = new RallyCryPartnerClient(activeConnection.apiBase, activeConnection.apiKey, options?.fetchImpl)
      const organizationKey = c.req.query("organizationKey") || undefined
      const q = c.req.query("q") || undefined
      const result = await client.listCompetitions({
        includeLinked: true,
        organizationKey,
        q,
        limit: 50,
      })
      return c.json(result)
    } catch (err) {
      if (err instanceof RallyCryApiError) {
        return c.json({ error: err.message, code: err.code }, err.status >= 400 ? (err.status as 400) : 502)
      }
      return c.json({ error: err instanceof Error ? err.message : "Failed to fetch competitions." }, 502)
    }
  })

  app.get("/api/oidc/config", (c) =>
    c.json({
      ...getOidcRuntimeState(),
      lastJwt: getLastIssuedJwt(),
    }),
  )

  app.post("/api/oidc/config", async (c) => {
    const raw = await c.req.json().catch(() => null)
    const parsed = OidcConfigInputSchema.safeParse(raw)
    if (!parsed.success) {
      return c.json({ error: "Invalid OIDC config." }, 400)
    }
    const next = updateOidcRuntimeState(parsed.data)
    return c.json({
      ...next,
      lastJwt: getLastIssuedJwt(),
    })
  })

  if (process.env.NODE_ENV === "production") {
    app.use("/*", serveStatic({ root: "./dist" }))
    app.get("*", serveStatic({ path: "./dist/index.html" }))
  }

  return app
}

if (import.meta.main) {
  const app = createStarterServer()
  Bun.serve({
    port: PORT,
    hostname: "0.0.0.0",
    fetch: app.fetch,
  })
}
