export type DataTier = 1 | 2 | 3

export type PersonaId = "player-primary" | "player-alt" | "captain" | "spectator"

export interface EmbedTheme {
  mode: "dark" | "light"
  primary: string
  secondary: string
  bg: string
  radius: number
  glass: number
  fontHeading: string
  fontBody: string
  hideBranding: boolean
}

export interface LinkedOrganization {
  id: number
  key: string | null
  name: string | null
}

export interface PartnerCompetitionSummary {
  id: number
  name: string | null
  state: string
  organizationKey: string | null
  organizationName: string | null
  bannerImage?: string | null
  cardImage?: string | null
  description?: string | null
  game?: {
    id: number | string
    name: string | null
    icon?: string | null
    image?: string | null
  } | null
}

export interface AppConnectionSsoStatus {
  id: number
  label: string
  issuerUrl: string
  clientId: string
  enabled: boolean
  allowOpaqueSubject: boolean
  tokenAuthMethod: string
  hasClientSecret: boolean
  redirectUri: string | null
}

export interface ConnectionStatus {
  connected: boolean
  apiBase: string
  webBase: string
  orgKey: string | null
  orgName: string | null
  inviteUrl: string | null
  scopes: string[]
  embedOrigins: string[]
  linkedOrganizations: LinkedOrganization[]
  ssoProvider: AppConnectionSsoStatus | null
  registrationError: string | null
  activeTier: DataTier
  activePersonaId: PersonaId
  personas: PartnerPersona[]
  ssoLabel: string
}

export interface PartnerPreset {
  id: string
  name: string
  description: string
  brandTitle: string
  theme: EmbedTheme
  defaultTier: DataTier
}

export interface PartnerPersona {
  id: PersonaId
  label: string
  sub: string
  handle: string
  email: string
  name: string
}

export interface PostMessageLogEntry {
  id: string
  timestamp: string
  direction: "host -> embed" | "embed -> host"
  type: string
  payload: unknown
}

export interface LastJwtSnapshot {
  header: Record<string, unknown>
  payload: Record<string, unknown>
  raw: string
  issuedAt: string
}
