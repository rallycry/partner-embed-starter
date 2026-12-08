import { useCallback, useEffect, useState } from "react"
import { HelpCircle, KeyRound, Menu, PlugZap, SlidersHorizontal, Trophy, Unplug } from "lucide-react"
import { CompetitionDiscovery } from "./components/CompetitionDiscovery"
import { CompetitionEmbedFrame } from "./components/CompetitionEmbedFrame"
import { InspectorDrawer } from "./components/InspectorDrawer"
import { PARTNER_PERSONAS, PARTNER_PRESETS } from "./shared/presets"
import type {
  ConnectionStatus,
  DataTier,
  EmbedTheme,
  LastJwtSnapshot,
  PartnerCompetitionSummary,
  PersonaId,
  PostMessageLogEntry,
} from "./shared/types"

const INITIAL_STATUS: ConnectionStatus = {
  connected: false,
  apiBase: "",
  webBase: "",
  orgKey: null,
  orgName: null,
  inviteUrl: null,
  scopes: [],
  embedOrigins: [],
  linkedOrganizations: [],
  ssoProvider: null,
  registrationError: null,
  activeTier: 1,
  activePersonaId: "player-primary",
  personas: PARTNER_PERSONAS,
  ssoLabel: "Partner SSO",
}

const TOP_NAV_SECTIONS = ["Home", "Games", "Competitions", "Apps", "Shop", "Prize Vault"] as const

function parseHexRgb(hex: string): [number, number, number] | null {
  const normalized = hex.trim().replace(/^#/, "")
  const expanded =
    normalized.length === 3
      ? normalized
          .split("")
          .map((ch) => `${ch}${ch}`)
          .join("")
      : normalized
  if (!/^[0-9a-f]{6}$/i.test(expanded)) return null
  return [
    Number.parseInt(expanded.slice(0, 2), 16),
    Number.parseInt(expanded.slice(2, 4), 16),
    Number.parseInt(expanded.slice(4, 6), 16),
  ]
}

function contrastOnHex(hex: string): string {
  const rgb = parseHexRgb(hex)
  if (!rgb) return "#ffffff"
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  const lum = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  return lum > 0.34 ? "#0b1622" : "#ffffff"
}

function rgbaFromHex(hex: string, alpha: number, fallback: string): string {
  const rgb = parseHexRgb(hex)
  if (!rgb) return fallback
  return `rgba(${String(rgb[0])}, ${String(rgb[1])}, ${String(rgb[2])}, ${String(alpha)})`
}

export function App() {
  const [connection, setConnection] = useState<ConnectionStatus>(INITIAL_STATUS)
  const [connectCode, setConnectCode] = useState("")
  const [manualOpen, setManualOpen] = useState(false)
  const [manualApiBase, setManualApiBase] = useState("https://api.dev.rallycry.gg")
  const [manualWebBase, setManualWebBase] = useState("https://dev.rallycry.gg")
  const [manualApiKey, setManualApiKey] = useState("")
  const [connecting, setConnecting] = useState(false)
  const [connectError, setConnectError] = useState<string | null>(null)

  const [competitions, setCompetitions] = useState<PartnerCompetitionSummary[]>([])
  const [loadingComps, setLoadingComps] = useState(false)
  const [compsError, setCompsError] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [orgFilter, setOrgFilter] = useState("")
  const [stateFilter, setStateFilter] = useState("")
  const [gameFilter, setGameFilter] = useState("")
  const [sortBy, setSortBy] = useState<"featured" | "name">("featured")
  const [subTab, setSubTab] = useState<"all" | "active" | "embed">("all")
  const [selectedCompetition, setSelectedCompetition] = useState<PartnerCompetitionSummary | null>(null)

  const [selectedPresetId, setSelectedPresetId] = useState(PARTNER_PRESETS[0]!.id)
  const [theme, setTheme] = useState<EmbedTheme>(PARTNER_PRESETS[0]!.theme)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  const [embedSrc, setEmbedSrc] = useState("")
  const [embedAuthState, setEmbedAuthState] = useState<{ authenticated: boolean; subject: string | null }>({
    authenticated: false,
    subject: null,
  })
  const [lastJwt, setLastJwt] = useState<LastJwtSnapshot | null>(null)
  const [messageLog, setMessageLog] = useState<PostMessageLogEntry[]>([])

  const activePreset = PARTNER_PRESETS.find((p) => p.id === selectedPresetId) ?? PARTNER_PRESETS[0]!
  const activePersona =
    connection.personas.find((p) => p.id === connection.activePersonaId) ?? PARTNER_PERSONAS[0]!

  useEffect(() => {
    const root = document.documentElement.style
    const isLight = theme.mode === "light"
    root.setProperty("--primary", theme.primary)
    root.setProperty("--secondary", theme.secondary)
    root.setProperty("--on-primary", contrastOnHex(theme.primary))
    root.setProperty("--bg", theme.bg)
    root.setProperty("--radius", `${String(theme.radius)}px`)
    root.setProperty("--font-heading", `"${theme.fontHeading}", "Inter", system-ui, sans-serif`)
    root.setProperty("--font-body", `"${theme.fontBody}", "Inter", system-ui, sans-serif`)
    root.setProperty("--active-pill-bg", rgbaFromHex(theme.primary, isLight ? 0.16 : 0.24, "rgba(93, 169, 233, 0.24)"))
    root.setProperty("--active-pill-fg", isLight ? theme.primary : "#7ec2ff")
    root.setProperty("--backdrop-glow", rgbaFromHex(theme.primary, isLight ? 0.08 : 0.11, "rgba(93, 169, 233, 0.11)"))

    const glassAlpha = Math.max(0.72, Math.min(0.98, theme.glass))
    if (isLight) {
      root.setProperty("--surface-1", `rgba(255, 255, 255, ${String(glassAlpha)})`)
      root.setProperty("--surface-2", "#edf1f7")
      root.setProperty("--surface-3", "#e2e8f2")
      root.setProperty("--text-primary", "#0f172a")
      root.setProperty("--text-secondary", "#475569")
      root.setProperty("--inspector-bg", "#f8fafc")
    } else {
      root.setProperty("--surface-1", `rgba(36, 40, 44, ${String(glassAlpha)})`)
      root.setProperty("--surface-2", "#2b3036")
      root.setProperty("--surface-3", "#343a41")
      root.setProperty("--text-primary", "#f1f5f9")
      root.setProperty("--text-secondary", "#9aa3ad")
      root.setProperty("--inspector-bg", "#1d2125")
    }
  }, [theme])

  const loadCompetitions = useCallback(async (orgKeyFilter: string, q: string) => {
    setLoadingComps(true)
    setCompsError(null)
    try {
      const url = new URL("/api/competitions", window.location.origin)
      if (orgKeyFilter) url.searchParams.set("organizationKey", orgKeyFilter)
      if (q.trim()) url.searchParams.set("q", q.trim())
      const res = await fetch(url.toString())
      const body = (await res.json()) as {
        items?: PartnerCompetitionSummary[]
        error?: string
      }
      if (!res.ok) throw new Error(body.error ?? "Failed to fetch competitions.")
      setCompetitions(body.items ?? [])
    } catch (err) {
      setCompsError(err instanceof Error ? err.message : "Failed to fetch competitions.")
      setCompetitions([])
    } finally {
      setLoadingComps(false)
    }
  }, [])

  const refreshConnection = useCallback(async () => {
    const res = await fetch("/api/connection")
    if (!res.ok) return
    const next = (await res.json()) as ConnectionStatus
    setConnection(next)
  }, [])

  const refreshOidc = useCallback(async () => {
    const res = await fetch("/api/oidc/config")
    if (!res.ok) return
    const body = (await res.json()) as {
      activeTier: DataTier
      activePersonaId: PersonaId
      lastJwt: LastJwtSnapshot | null
    }
    setLastJwt(body.lastJwt)
    setConnection((prev) => ({
      ...prev,
      activeTier: body.activeTier,
      activePersonaId: body.activePersonaId,
    }))
  }, [])

  useEffect(() => {
    void refreshConnection()
    void refreshOidc()
  }, [refreshConnection, refreshOidc])

  useEffect(() => {
    if (!connection.connected) {
      setCompetitions([])
      return
    }
    void loadCompetitions(orgFilter, search)
  }, [connection.connected, orgFilter, search, loadCompetitions])

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault()
    setConnecting(true)
    setConnectError(null)
    try {
      const payload = manualOpen
        ? {
            apiBase: manualApiBase.trim(),
            webBase: manualWebBase.trim(),
            apiKey: manualApiKey.trim(),
            publicOrigin: window.location.origin,
          }
        : {
            connectionCode: connectCode.trim(),
            publicOrigin: window.location.origin,
          }
      const res = await fetch("/api/connection", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      })
      const body = (await res.json()) as ConnectionStatus & { error?: string }
      if (!res.ok) throw new Error(body.error ?? "Failed to connect.")
      setConnection(body)
      setSelectedCompetition(null)
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : "Failed to connect.")
    } finally {
      setConnecting(false)
    }
  }

  const handleDisconnect = async () => {
    await fetch("/api/connection", { method: "DELETE" })
    setConnection(INITIAL_STATUS)
    setCompetitions([])
    setSelectedCompetition(null)
    setMessageLog([])
    setLastJwt(null)
  }

  const handleSelectPreset = (id: string) => {
    const preset = PARTNER_PRESETS.find((p) => p.id === id)
    if (!preset) return
    setSelectedPresetId(preset.id)
    setTheme(preset.theme)
  }

  const handleOidcChange = async (patch: { activeTier?: DataTier; activePersonaId?: PersonaId }) => {
    const res = await fetch("/api/oidc/config", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    })
    if (!res.ok) return
    const body = (await res.json()) as {
      activeTier: DataTier
      activePersonaId: PersonaId
      lastJwt: LastJwtSnapshot | null
    }
    setLastJwt(body.lastJwt)
    setConnection((prev) => ({
      ...prev,
      activeTier: body.activeTier,
      activePersonaId: body.activePersonaId,
    }))
  }

  const logIframeMessage = useCallback(
    (direction: PostMessageLogEntry["direction"], type: string, payload: unknown) => {
      setMessageLog((prev) => [
        {
          id: `${String(Date.now())}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date().toISOString(),
          direction,
          type,
          payload,
        },
        ...prev.slice(0, 39),
      ])
    },
    [],
  )

  const orgOptions = [
    ...(connection.orgKey ? [{ key: connection.orgKey, label: connection.orgName ?? connection.orgKey }] : []),
    ...connection.linkedOrganizations
      .filter((org): org is NonNullable<typeof org> & { key: string } => Boolean(org.key))
      .map((org) => ({ key: org.key, label: org.name ?? org.key })),
  ]

  const openFirstOrReturn = (tab: "all" | "active" | "embed") => {
    setSubTab(tab)
    if (tab === "embed") {
      if (!selectedCompetition && competitions[0]) {
        setSelectedCompetition(competitions[0])
      }
      return
    }
    setSelectedCompetition(null)
    setStateFilter(tab === "active" ? "IN_PROGRESS" : "")
  }

  return (
    <div className={`launcher-app${inspectorOpen ? " inspector-open" : ""}`}>
      <header className="launcher-topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="circle-btn mobile-only"
            onClick={() => setMobileNavOpen((v) => !v)}
            aria-label="Toggle filters"
          >
            <Menu size={16} />
          </button>
          <button
            type="button"
            className="brand-lockup"
            onClick={() => {
              setSelectedCompetition(null)
              setSubTab("all")
            }}
          >
            <span className="brand-badge" aria-hidden="true">
              <svg viewBox="0 0 28 28" width="20" height="20" fill="none">
                <circle cx="10.5" cy="14" r="5" stroke="currentColor" strokeWidth="2.4" />
                <circle cx="17.5" cy="14" r="5" stroke="currentColor" strokeWidth="2.4" />
              </svg>
            </span>
            <span className="brand-wordmark">{activePreset.brandTitle.toUpperCase()}</span>
          </button>
        </div>

        <div className="topbar-center">
          <nav className="floating-nav" aria-label="Launcher navigation">
            {TOP_NAV_SECTIONS.map((label) => (
              <button
                key={label}
                type="button"
                className={`floating-nav-item${label === "Competitions" ? " active" : ""}`}
                onClick={() => {
                  if (label === "Competitions" || label === "Home") {
                    setSelectedCompetition(null)
                    setSubTab("all")
                  } else if (label === "Apps") {
                    setInspectorOpen(true)
                  }
                }}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="floating-subnav" role="tablist" aria-label="Competition views">
            <button
              type="button"
              className={`subnav-item${!selectedCompetition && subTab === "all" ? " active" : ""}`}
              onClick={() => openFirstOrReturn("all")}
            >
              All Events
            </button>
            <button
              type="button"
              className={`subnav-item${!selectedCompetition && subTab === "active" ? " active" : ""}`}
              onClick={() => openFirstOrReturn("active")}
            >
              Active
            </button>
            <button
              type="button"
              className={`subnav-item${selectedCompetition !== null || subTab === "embed" ? " active" : ""}`}
              onClick={() => openFirstOrReturn("embed")}
            >
              Embed View
            </button>
          </div>
        </div>

        <div className="topbar-right">
          <button
            type="button"
            className={`circle-btn${inspectorOpen ? " active" : ""}`}
            onClick={() => setInspectorOpen((v) => !v)}
            aria-label="Inspector"
            data-testid="toggle-inspector-btn"
          >
            <HelpCircle size={16} />
          </button>

          <button
            type="button"
            className="user-pill"
            onClick={() => setInspectorOpen((v) => !v)}
            data-testid="connection-status-text"
          >
            <span className={`conn-dot${connection.connected ? " online" : ""}`} />
            <span className="user-pill-text">
              <strong>{activePersona.handle}</strong>
              <small>
                {connection.connected
                  ? `${connection.orgName ?? connection.orgKey ?? "Connected"} · Tier ${String(connection.activeTier)}`
                  : "Disconnected"}
              </small>
            </span>
            <SlidersHorizontal size={14} className="hide-xs" />
          </button>

          {connection.connected ? (
            <button
              type="button"
              className="circle-btn"
              aria-label="Disconnect"
              onClick={() => void handleDisconnect()}
              data-testid="disconnect-btn"
              title="Disconnect sandbox"
            >
              <Unplug size={15} />
            </button>
          ) : null}
        </div>
      </header>

      {!connection.connected ? (
        <form className="connect-bar" onSubmit={(e) => void handleConnect(e)}>
          {!manualOpen ? (
            <div className="connect-row">
              <input
                className="text-input grow"
                type="text"
                placeholder="Paste rc_connect_... sandbox setup code"
                value={connectCode}
                onChange={(e) => setConnectCode(e.target.value)}
                data-testid="connect-code-input"
                required
              />
              <button type="submit" className="tonal-btn primary" disabled={connecting} data-testid="connect-submit-btn">
                <PlugZap size={14} /> {connecting ? "Connecting" : "Connect"}
              </button>
              <button type="button" className="tonal-btn" onClick={() => setManualOpen(true)}>
                Manual fields
              </button>
            </div>
          ) : (
            <div className="connect-manual">
              <input
                className="text-input"
                type="url"
                placeholder="API base (https://api.dev.rallycry.gg)"
                value={manualApiBase}
                onChange={(e) => setManualApiBase(e.target.value)}
                required
              />
              <input
                className="text-input"
                type="url"
                placeholder="Web base (https://dev.rallycry.gg)"
                value={manualWebBase}
                onChange={(e) => setManualWebBase(e.target.value)}
                required
              />
              <input
                className="text-input"
                type="password"
                placeholder="Developer API key (rck_...)"
                value={manualApiKey}
                onChange={(e) => setManualApiKey(e.target.value)}
                required
              />
              <button type="submit" className="tonal-btn primary" disabled={connecting}>
                <PlugZap size={14} /> {connecting ? "Connecting" : "Connect"}
              </button>
              <button type="button" className="tonal-btn" onClick={() => setManualOpen(false)}>
                Use code
              </button>
            </div>
          )}
          {connectError ? (
            <div className="error-banner" role="alert">
              {connectError}
            </div>
          ) : null}
        </form>
      ) : connection.registrationError ? (
        <div className="warn-banner">{connection.registrationError}</div>
      ) : null}

      <div className="launcher-body">
        <aside className={`filter-rail${mobileNavOpen ? " mobile-open" : ""}`}>
          <div className="rail-header">
            <div className="rail-title">Competitions</div>
            <p className="rail-subtitle">
              Browse live tournaments across your linked Rally Cry organizations.
            </p>
          </div>

          <div className="rail-section">
            <div className="rail-label">STATE</div>
            <button
              type="button"
              className={`rail-pill${stateFilter === "" ? " active" : ""}`}
              onClick={() => {
                setStateFilter("")
                setSelectedCompetition(null)
                setMobileNavOpen(false)
              }}
            >
              All
            </button>
            <button
              type="button"
              className={`rail-pill${stateFilter === "IN_PROGRESS" ? " active" : ""}`}
              onClick={() => {
                setStateFilter("IN_PROGRESS")
                setSelectedCompetition(null)
                setMobileNavOpen(false)
              }}
            >
              In Progress
            </button>
            <button
              type="button"
              className={`rail-pill${stateFilter === "REGISTRATION" ? " active" : ""}`}
              onClick={() => {
                setStateFilter("REGISTRATION")
                setSelectedCompetition(null)
                setMobileNavOpen(false)
              }}
            >
              Open
            </button>
          </div>

          {orgOptions.length > 0 ? (
            <div className="rail-section">
              <div className="rail-label">ORGANIZATIONS</div>
              <button
                type="button"
                className={`rail-pill${orgFilter === "" ? " active" : ""}`}
                onClick={() => {
                  setOrgFilter("")
                  setSelectedCompetition(null)
                  setMobileNavOpen(false)
                }}
                data-testid="org-filter-all"
              >
                All linked
              </button>
              {orgOptions.map((org) => (
                <button
                  key={org.key}
                  type="button"
                  className={`rail-pill${orgFilter === org.key ? " active" : ""}`}
                  onClick={() => {
                    setOrgFilter(org.key)
                    setSelectedCompetition(null)
                    setMobileNavOpen(false)
                  }}
                  data-testid={`org-filter-${org.key}`}
                >
                  {org.label}
                </button>
              ))}
            </div>
          ) : null}

          <div className="rail-footer">
            <div className="rail-status">
              <KeyRound size={13} />
              <span>
                Tier {String(connection.activeTier)} · {activePersona.label}
              </span>
            </div>
            {connection.inviteUrl ? (
              <a className="tonal-btn compact" href={connection.inviteUrl} target="_blank" rel="noreferrer">
                <Trophy size={13} /> Open sandbox org invite
              </a>
            ) : null}
          </div>
        </aside>

        <main className="main-stage">
          {selectedCompetition ? (
            <CompetitionEmbedFrame
              competition={selectedCompetition}
              webBase={connection.webBase}
              sandboxOrgKey={connection.orgKey}
              ssoLabel={connection.ssoLabel}
              theme={theme}
              onBack={() => setSelectedCompetition(null)}
              onIframeMessage={logIframeMessage}
              onEmbedSrcChange={setEmbedSrc}
              onReadyStateChange={(next) => {
                setEmbedAuthState(next)
                if (next.authenticated) void refreshOidc()
              }}
            />
          ) : (
            <CompetitionDiscovery
              connected={connection.connected}
              loading={loadingComps}
              error={compsError}
              competitions={competitions}
              search={search}
              onSearchChange={setSearch}
              stateFilter={stateFilter}
              gameFilter={gameFilter}
              onGameFilterChange={setGameFilter}
              sortBy={sortBy}
              onSortByChange={setSortBy}
              orgFilter={orgFilter}
              onOrgFilterChange={setOrgFilter}
              linkedOrganizations={connection.linkedOrganizations}
              ownOrgKey={connection.orgKey}
              ownOrgName={connection.orgName}
              onSelectCompetition={(comp) => {
                setSelectedCompetition(comp)
                setSubTab("embed")
              }}
            />
          )}
        </main>

        <InspectorDrawer
          open={inspectorOpen}
          onClose={() => setInspectorOpen(false)}
          connection={connection}
          presets={PARTNER_PRESETS}
          selectedPresetId={selectedPresetId}
          onSelectPreset={handleSelectPreset}
          theme={theme}
          onThemeChange={(patch) => setTheme((prev) => ({ ...prev, ...patch }))}
          onOidcChange={(patch) => void handleOidcChange(patch)}
          onRefreshOidc={() => void refreshOidc()}
          lastJwt={lastJwt}
          embedSrc={embedSrc}
          embedAuthState={embedAuthState}
          messageLog={messageLog}
        />
      </div>
    </div>
  )
}
export default App
