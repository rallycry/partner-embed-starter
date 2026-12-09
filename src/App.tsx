import { useCallback, useEffect, useState } from "react"
import { HelpCircle, Menu, PlugZap, SlidersHorizontal, Trophy, Unplug } from "lucide-react"
import { CompetitionDiscovery } from "./components/CompetitionDiscovery"
import { CompetitionEmbedFrame } from "./components/CompetitionEmbedFrame"
import { InspectorDrawer } from "./components/InspectorDrawer"
import { PARTNER_PRESETS } from "./shared/presets"
import type {
  ConnectionStatus,
  EmbedAuthState,
  EmbedTheme,
  PartnerCompetitionSummary,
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
  ssoLabel: "Partner SSO",
}

const TOP_NAV_SECTIONS = ["Home", "Games", "Arcade", "Apps", "Shop", "Prize Vault"] as const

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
  const [connectionLoading, setConnectionLoading] = useState(true)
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
  const [orgFilter, setOrgFilter] = useState<string | null>(null)
  const [stateFilter, setStateFilter] = useState("")
  const [gameFilter, setGameFilter] = useState("")
  const [sortBy, setSortBy] = useState<"featured" | "name">("featured")
  const [subTab, setSubTab] = useState<"all" | "active" | "embed">("all")
  const [selectedCompetition, setSelectedCompetition] = useState<PartnerCompetitionSummary | null>(null)

  const [selectedPresetId, setSelectedPresetId] = useState(PARTNER_PRESETS[0]!.id)
  const [theme, setTheme] = useState<EmbedTheme>(PARTNER_PRESETS[0]!.theme)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [sessionActionsTarget, setSessionActionsTarget] = useState<HTMLDivElement | null>(null)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  const [embedSrc, setEmbedSrc] = useState("")
  const [embedAuthState, setEmbedAuthState] = useState<EmbedAuthState>({
    authenticated: false,
    subject: null,
  })
  const [messageLog, setMessageLog] = useState<PostMessageLogEntry[]>([])

  const showingEmbed = subTab === "embed" && selectedCompetition !== null
  const orgKeyFilter = orgFilter ?? connection.orgKey ?? ""
  const activePreset = PARTNER_PRESETS.find((p) => p.id === selectedPresetId) ?? PARTNER_PRESETS[0]!

  useEffect(() => {
    const root = document.documentElement.style
    const isLight = theme.mode === "light"
    root.setProperty("--primary", theme.primary)
    root.setProperty("--secondary", theme.secondary)
    root.setProperty("--on-primary", contrastOnHex(theme.action))
    root.setProperty("--bg", theme.bg)
    root.setProperty("--action", theme.action)
    root.setProperty("--radius", `${String(theme.radius)}px`)
    root.setProperty("--font-heading", `"${theme.fontHeading}", "Inter", system-ui, sans-serif`)
    root.setProperty("--font-body", `"${theme.fontBody}", "Inter", system-ui, sans-serif`)
    root.setProperty("--active-pill-bg", rgbaFromHex(theme.primary, isLight ? 0.16 : 0.24, "rgba(93, 169, 233, 0.24)"))
    root.setProperty("--active-pill-fg", isLight ? theme.action : theme.primary)
    root.setProperty("--backdrop-glow", rgbaFromHex(theme.primary, isLight ? 0.08 : 0.11, "rgba(93, 169, 233, 0.11)"))

    root.setProperty("--surface-1", rgbaFromHex(theme.surface, theme.glass, theme.surface))
    root.setProperty("--surface-2", theme.surface)
    root.setProperty("--surface-3", `color-mix(in srgb, ${theme.surface} 88%, ${isLight ? "black" : "white"})`)
    root.setProperty("--inspector-bg", theme.surface)
    if (isLight) {
      root.setProperty("--text-primary", "#0f172a")
      root.setProperty("--text-secondary", "#475569")
    } else {
      root.setProperty("--text-primary", "#f1f5f9")
      root.setProperty("--text-secondary", "#9aa3ad")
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
    try {
      const res = await fetch("/api/connection")
      if (!res.ok) throw new Error("The demo connection is unavailable. Reload to try again.")
      setConnection(await res.json() as ConnectionStatus)
    } catch {
      setConnectError("The demo connection is unavailable. Reload to try again.")
    } finally {
      setConnectionLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshConnection()
  }, [refreshConnection])

  useEffect(() => {
    if (!connection.connected) {
      setCompetitions([])
      return
    }
    void loadCompetitions(orgKeyFilter, search)
  }, [connection.connected, orgKeyFilter, search, loadCompetitions])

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
      setEmbedAuthState({ authenticated: false, subject: null })
      setSubTab("all")
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : "Failed to connect.")
    } finally {
      setConnecting(false)
    }
  }

  const handleDisconnect = async () => {
    setConnectError(null)
    try {
      const res = await fetch("/api/connection", { method: "DELETE" })
      if (!res.ok) {
        const body = await res.json() as { error?: string }
        throw new Error(body.error ?? "Failed to disconnect.")
      }
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : "Failed to disconnect.")
      return
    }
    setConnection(INITIAL_STATUS)
    setOrgFilter(null)
    setCompetitions([])
    setSelectedCompetition(null)
    setEmbedAuthState({ authenticated: false, subject: null })
    setSubTab("all")
    setMessageLog([])
  }

  const handleSelectPreset = (id: string) => {
    const preset = PARTNER_PRESETS.find((p) => p.id === id)
    if (!preset) return
    setSelectedPresetId(preset.id)
    setTheme(preset.theme)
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
    setStateFilter(tab === "active" ? "IN_PROGRESS" : "")
  }

  return (
    <div className={`launcher-app${inspectorOpen ? " inspector-open" : ""}${showingEmbed ? " embed-open" : ""}`}>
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
            onClick={() => openFirstOrReturn("all")}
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
                disabled={label === "Games" || label === "Shop" || label === "Prize Vault"}
                className={`floating-nav-item${label === "Arcade" ? " active" : ""}`}
                onClick={() => {
                  if (label === "Arcade" || label === "Home") {
                    openFirstOrReturn("all")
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
              className={`subnav-item${subTab === "all" ? " active" : ""}`}
              onClick={() => openFirstOrReturn("all")}
            >
              Browse
            </button>
            <button
              type="button"
              className={`subnav-item${subTab === "active" ? " active" : ""}`}
              onClick={() => openFirstOrReturn("active")}
            >
              Active
            </button>
            <button
              type="button"
              className={`subnav-item${showingEmbed ? " active" : ""}`}
              onClick={() => openFirstOrReturn("embed")}
            >
              Selected Event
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
              <strong>{embedAuthState.authenticated ? "Demo player" : "Guest"}</strong>
              <small>
                {connection.connected
                  ? `${connection.orgName ?? connection.orgKey ?? "Connected"}`
                  : "Disconnected"}
              </small>
            </span>
            <SlidersHorizontal size={14} className="hide-xs" />
          </button>

          {connection.connected && !connection.hosted ? (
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

      {!connectionLoading && !connection.connected && !connection.hosted ? (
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
      ) : connectError || connection.registrationError ? (
        <div className="warn-banner" role="alert">{connectError || connection.registrationError}</div>
      ) : null}

      <div className="launcher-body">
        <aside className={`filter-rail${mobileNavOpen ? " mobile-open" : ""}`}>
          <div className="rail-header">
            <div className="rail-title">Competitions</div>
            <p className="rail-subtitle">
              Find your next tournament.
            </p>
          </div>

          <div className="rail-section">
            <div className="rail-label">STATE</div>
            <button
              type="button"
              className={`rail-pill${stateFilter === "" ? " active" : ""}`}
              onClick={() => {
                openFirstOrReturn("all")
                setMobileNavOpen(false)
              }}
            >
              All
            </button>
            <button
              type="button"
              className={`rail-pill${stateFilter === "IN_PROGRESS" ? " active" : ""}`}
              onClick={() => {
                openFirstOrReturn("active")
                setMobileNavOpen(false)
              }}
            >
              In Progress
            </button>
          </div>

          {orgOptions.length > 0 ? (
            <div className="rail-section">
              <div className="rail-label">ORGANIZATIONS</div>
              <button
                type="button"
                className={`rail-pill${orgKeyFilter === "" ? " active" : ""}`}
                onClick={() => {
                  setOrgFilter("")
                  setSubTab((tab) => tab === "embed" ? "all" : tab)
                  setMobileNavOpen(false)
                }}
                data-testid="org-filter-all"
              >
                All organizations
              </button>
              {orgOptions.map((org) => (
                <button
                  key={org.key}
                  type="button"
                  className={`rail-pill${orgKeyFilter === org.key ? " active" : ""}`}
                  onClick={() => {
                    setOrgFilter(org.key)
                    setSubTab((tab) => tab === "embed" ? "all" : tab)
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
              hidden={!showingEmbed}
              authenticated={embedAuthState.authenticated}
              sessionActionsTarget={sessionActionsTarget}
              onIframeMessage={logIframeMessage}
              onEmbedSrcChange={setEmbedSrc}
              onReadyStateChange={setEmbedAuthState}
            />
          ) : null}
          {!showingEmbed ? (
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
              orgFilter={orgKeyFilter}
              onOrgFilterChange={setOrgFilter}
              linkedOrganizations={connection.linkedOrganizations}
              ownOrgKey={connection.orgKey}
              ownOrgName={connection.orgName}
              onSelectCompetition={(comp) => {
                setSelectedCompetition(comp)
                setSubTab("embed")
              }}
            />
          ) : null}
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
          embedSrc={embedSrc}
          embedAuthState={embedAuthState}
          sessionActionsRef={setSessionActionsTarget}
          messageLog={messageLog}
        />
      </div>
    </div>
  )
}
export default App
