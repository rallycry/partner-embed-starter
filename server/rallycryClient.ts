import { z } from "zod"
import type {
  AppConnectionSsoStatus,
  LinkedOrganization,
  PartnerCompetitionSummary,
} from "../src/shared/types"

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

const ConnectionCodeSchema = z.object({
  v: z.literal(1),
  apiBase: z.string().url(),
  webBase: z.string().url(),
  apiKey: z.string().min(1),
  orgKey: z.string().min(1).optional(),
  inviteUrl: z.string().url().optional(),
})

export interface DecodedConnectionConfig {
  apiBase: string
  webBase: string
  apiKey: string
  orgKey?: string
  inviteUrl?: string
}

export function decodeConnectionCode(raw: string): DecodedConnectionConfig {
  const trimmed = raw.trim()
  if (!trimmed.startsWith("rc_connect_")) {
    throw new Error("Connection code must start with rc_connect_.")
  }
  const encoded = trimmed.slice("rc_connect_".length)
  let decoded: unknown
  try {
    decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))
  } catch {
    throw new Error("Connection code is not valid base64url JSON.")
  }
  const parsed = ConnectionCodeSchema.safeParse(decoded)
  if (!parsed.success) {
    throw new Error("Connection code payload is invalid.")
  }
  return {
    apiBase: parsed.data.apiBase.replace(/\/+$/, ""),
    webBase: parsed.data.webBase.replace(/\/+$/, ""),
    apiKey: parsed.data.apiKey,
    orgKey: parsed.data.orgKey,
    inviteUrl: parsed.data.inviteUrl,
  }
}

export interface DeveloperMeResponse {
  id: number
  name: string
  organizationId: number
  organizationKey: string | null
  organizationName: string | null
  scopes: string[]
  embedOrigins: string[]
  linkedOrganizations: LinkedOrganization[]
}

export interface DeveloperAppConnectionResponse {
  organizationId: number
  organizationKey: string | null
  organizationName: string | null
  embedOrigins: string[]
  ssoProvider: AppConnectionSsoStatus | null
}

export class RallyCryApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

async function readApiResponse<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) {
    const errObj = body && typeof body.error === "object" && body.error !== null ? (body.error as Record<string, unknown>) : null
    const code = typeof errObj?.code === "string" ? errObj.code : `http_${String(res.status)}`
    const message =
      typeof errObj?.message === "string"
        ? errObj.message
        : `Rally Cry API responded with status ${String(res.status)}.`
    throw new RallyCryApiError(res.status, code, message)
  }
  return body as T
}

export class RallyCryPartnerClient {
  constructor(
    private readonly apiBase: string,
    private readonly apiKey: string,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      authorization: `Bearer ${this.apiKey}`,
      ...extra,
    }
  }

  async getMe(): Promise<DeveloperMeResponse> {
    const res = await this.fetchImpl(`${this.apiBase}/developer/v1/me`, {
      headers: this.headers(),
    })
    return readApiResponse<DeveloperMeResponse>(res)
  }

  async getAppConnection(): Promise<DeveloperAppConnectionResponse> {
    const res = await this.fetchImpl(`${this.apiBase}/developer/v1/app-connection`, {
      headers: this.headers(),
    })
    return readApiResponse<DeveloperAppConnectionResponse>(res)
  }

  async updateAppConnection(payload: {
    embedOrigins?: string[]
    replaceIssuer?: boolean
    ssoProvider?: {
      label: string
      issuerUrl: string
      clientId: string
      clientSecret?: string
      enabled?: boolean
      tokenAuthMethod?: "CLIENT_SECRET_BASIC" | "CLIENT_SECRET_POST"
    } | null
  }): Promise<DeveloperAppConnectionResponse> {
    const res = await this.fetchImpl(`${this.apiBase}/developer/v1/app-connection`, {
      method: "PUT",
      headers: this.headers({ "content-type": "application/json" }),
      body: JSON.stringify(payload),
    })
    return readApiResponse<DeveloperAppConnectionResponse>(res)
  }

  async listCompetitions(params: {
    includeLinked?: boolean
    organizationKey?: string
    q?: string
    limit?: number
  }): Promise<{ items: PartnerCompetitionSummary[]; nextCursor: string | null; total: number }> {
    const url = new URL(`${this.apiBase}/developer/v1/competitions`)
    url.searchParams.set("includeLinked", String(params.includeLinked ?? true))
    if (params.organizationKey) url.searchParams.set("organizationKey", params.organizationKey)
    if (params.q) url.searchParams.set("q", params.q)
    url.searchParams.set("limit", String(params.limit ?? 50))
    url.searchParams.set("excludeStates", "CONCLUDED")
    const res = await this.fetchImpl(url.toString(), {
      headers: this.headers(),
    })
    return readApiResponse<{ items: PartnerCompetitionSummary[]; nextCursor: string | null; total: number }>(res)
  }
}
