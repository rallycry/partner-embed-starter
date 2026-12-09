export interface EmbedTheme {
  mode: "dark" | "light"
  primary: string
  secondary: string
  bg: string
  surface: string
  action: string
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
  image?: string | null
  disambiguatingDescription?: string | null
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
  hosted?: boolean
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
  ssoLabel: string
}

export interface PartnerPreset {
  id: string
  name: string
  description: string
  brandTitle: string
  theme: EmbedTheme
}

export interface PostMessageLogEntry {
  id: string
  timestamp: string
  direction: "host -> embed" | "embed -> host"
  type: string
  payload: unknown
}

export interface EmbedReadyMessage {
  type: "rc:embed:ready"
  version: 1
  competitionId: number
  authenticated: boolean
  subject: string | null
}

export type EmbedAuthState = Pick<EmbedReadyMessage, "authenticated" | "subject">

export interface EmbedSsoMessage {
  type: "rc:embed:auth:sso"
}
