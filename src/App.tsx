import { useCallback, useEffect, useState } from "react"
import { KeyRound, Menu, PanelRight, PlugZap, SlidersHorizontal, Trophy, Unplug } from "lucide-react"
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
  const [selectedCompetition, setSelectedCompetition] = useState<PartnerCompetitionSummary | null>(null)

  const [selectedPresetId, setSelectedPresetId] = useState(PARTNER_PRESETS[0]!.id)
  const [theme, setTheme] = useState<EmbedTheme>(PARTNER_PRESETS[0]!.theme)
  const [inspectorOpen, setInspectorOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth > 960 : true,
  )
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  const [embedSrc, setEmbedSrc] = useState("")
  const [embedAuthState, setEmbedAuthState] = useState<{ authenticated: boolean; subject: string | null }>({
    authenticated: false,
    subject: null,
  })
  const [lastJwt, setLastJwt] = useState<LastJwtSnapshot | null>(null)
  const [messageLog, setMessageLog] = useState<PostMessageLogEntry[]>([])

  const activePreset = PARTNER_PRESETS.find((p) => p.id === selectedPresetId) ?? PARTNER_PRESETS[0]!

  useEffect(() => {
    const root = document.documentElement.style
    root.setProperty("--primary", theme.primary)
    root.setProperty("--secondary", theme.secondary)
    root.setProperty("--bg", theme.bg)
    root.setProperty("--radius", `${String(theme.radius)}px`)
    if (theme.mode === "light") {
      root.setProperty("--surface-1", "#e9eef7")
      root.setProperty("--surface-2", "#ffffff")
      root.setProperty("--surface-3", "#dce4f2")
      root.setProperty("--text-primary", "#0f172a")
      root.setProperty("--text-secondary", "#475569")
    } else {
      root.setProperty("--surface-1", "#111827")
      root.setProperty("--surface-2", "#182235")
      root.setProperty("--surface-3", "#22304a")
      root.setProperty("--text-primary", "#f1f5f9")
      root.setProperty("--text-secondary", "#94a3b8")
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

  return (
    <div className={`app-shell${inspectorOpen ? " inspector-open" : ""}`}>
      <aside className={`sidebar${mobileNavOpen ? " mobile-open" : ""}`}>
        <div className="sidebar-brand">
          <div className="brand-mark">{activePreset.brandTitle.slice(0, 2).toUpperCase()}</div>
          <div className="brand-meta">
            <div className="brand-title">{activePreset.brandTitle}</div>
            <div className="brand-sub">{activePreset.name}</div>
          </div>
        </div>

        <nav className="nav-list" aria-label="Partner sections">
          <button
            type="button"
            className={`nav-item${selectedCompetition === null ? " active" : ""}`}
            onClick={() => {
              setSelectedCompetition(null)
              setMobileNavOpen(false)
            }}
          >
            <Trophy size={16} /> Competitions
          </button>
          <button
            type="button"
            className="nav-item"
            onClick={() => {
              setInspectorOpen((v) => !v)
              setMobileNavOpen(false)
            }}
          >
            <SlidersHorizontal size={16} /> Theme & OIDC
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="status-row">
            <KeyRound size={14} />
            <span>
              Tier {String(connection.activeTier)} ·{" "}
              {connection.personas.find((p) => p.id === connection.activePersonaId)?.label ?? "Player"}
            </span>
          </div>
          {connection.inviteUrl ? (
            <a className="tonal-btn compact" href={connection.inviteUrl} target="_blank" rel="noreferrer">
              Open sandbox org invite
            </a>
          ) : null}
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="tonal-btn mobile-only"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label="Toggle navigation"
            >
              <Menu size={16} />
            </button>
            <span className={`conn-dot${connection.connected ? " online" : ""}`} />
            <span className="topbar-status" data-testid="connection-status-text">
              {connection.connected
                ? `${connection.orgName ?? connection.orgKey ?? "Connected"} (${String(connection.linkedOrganizations.length)} linked)`
                : "Disconnected"}
            </span>
          </div>

          <div className="topbar-right">
            {connection.connected ? (
              <button
                type="button"
                className="tonal-btn"
                aria-label="Disconnect"
                onClick={() => void handleDisconnect()}
                data-testid="disconnect-btn"
              >
                <Unplug size={14} /> <span className="hide-xs">Disconnect</span>
              </button>
            ) : null}
            <button
              type="button"
              className={`tonal-btn${inspectorOpen ? " primary" : ""}`}
              onClick={() => setInspectorOpen((v) => !v)}
              data-testid="toggle-inspector-btn"
            >
              <PanelRight size={14} /> Inspector
            </button>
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
                  placeholder="API base (http://localhost:9080)"
                  value={manualApiBase}
                  onChange={(e) => setManualApiBase(e.target.value)}
                  required
                />
                <input
                  className="text-input"
                  type="url"
                  placeholder="Web base (http://localhost:4000)"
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

        <main className="main-scroll">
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
              orgFilter={orgFilter}
              onOrgFilterChange={setOrgFilter}
              linkedOrganizations={connection.linkedOrganizations}
              ownOrgKey={connection.orgKey}
              ownOrgName={connection.orgName}
              onSelectCompetition={setSelectedCompetition}
            />
          )}
        </main>
      </div>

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
  )
}
export default App
