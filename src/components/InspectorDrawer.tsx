import { useState } from "react"
import { Copy, X } from "lucide-react"
import type {
  ConnectionStatus,
  EmbedTheme,
  PartnerPreset,
  PostMessageLogEntry,
} from "../shared/types"

interface InspectorDrawerProps {
  open: boolean
  onClose: () => void
  connection: ConnectionStatus
  presets: PartnerPreset[]
  selectedPresetId: string
  onSelectPreset: (id: string) => void
  theme: EmbedTheme
  onThemeChange: (patch: Partial<EmbedTheme>) => void
  embedSrc: string
  embedAuthState: { authenticated: boolean; subject: string | null }
  sessionActionsRef: (target: HTMLDivElement | null) => void
  messageLog: PostMessageLogEntry[]
}

const EMBED_FONT_OPTIONS = [
  "Inter",
  "Poppins",
  "Manrope",
  "Plus Jakarta Sans",
  "Space Grotesk",
  "DM Sans",
  "Outfit",
  "Sora",
  "IBM Plex Sans",
] as const

export function InspectorDrawer({
  open,
  onClose,
  connection,
  presets,
  selectedPresetId,
  onSelectPreset,
  theme,
  onThemeChange,
  embedSrc,
  embedAuthState,
  sessionActionsRef,
  messageLog,
}: InspectorDrawerProps) {
  const [copied, setCopied] = useState(false)

  if (!open) return null

  const snippet = `<iframe src="${embedSrc || "https://rallycry.gg/my-org/competition/123?noLayout=1&embed=1&mode=dark"}" />

iframe.contentWindow.postMessage({
  type: "rc:embed:theme",
  theme: {
    mode: "${theme.mode}",
    primary: "${theme.primary}",
    secondary: "${theme.secondary}",
    bg: "${theme.bg}",
    surface: "${theme.surface}",
    action: "${theme.action}",
    radius: ${String(theme.radius)},
    glass: ${String(theme.glass)},
    fontHeading: "${theme.fontHeading}",
    fontBody: "${theme.fontBody}"
  }
}, rcOrigin);

iframe.contentWindow.postMessage({
  type: "rc:embed:auth:sso",
  orgKey: "${connection.orgKey ?? "partner-sandbox"}"
}, rcOrigin);`

  const copySnippet = () => {
    void navigator.clipboard?.writeText(snippet)
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }

  return (
    <aside className="inspector-drawer" data-testid="inspector-drawer" aria-label="Integration inspector">
      <div className="inspector-head">
        <strong>Integration controls</strong>
        <button
          type="button"
          className="tonal-btn compact"
          onClick={onClose}
          aria-label="Close inspector"
          data-testid="close-inspector-btn"
        >
          <X size={15} />
        </button>
      </div>

      <div className="inspector-body">
        <section className="inspector-block">
          <h3>Theme & branding</h3>
          <label className="field-label">
            Preset
            <select
              className="select-input"
              value={selectedPresetId}
              onChange={(e) => onSelectPreset(e.target.value)}
              data-testid="preset-select"
            >
              {presets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </select>
          </label>
          <div className="field-grid">
            <label className="field-label">
              Mode
              <select
                className="select-input"
                value={theme.mode}
                onChange={(e) => onThemeChange({ mode: e.target.value as "dark" | "light" })}
                data-testid="theme-mode-select"
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
              </select>
            </label>
            <label className="field-label">
              Font family
              <select
                className="select-input"
                value={theme.fontBody}
                onChange={(e) => onThemeChange({ fontHeading: e.target.value, fontBody: e.target.value })}
                data-testid="theme-font-select"
              >
                {EMBED_FONT_OPTIONS.map((font) => (
                  <option key={font} value={font}>
                    {font}
                  </option>
                ))}
              </select>
            </label>
            {([
              ["primary", "Primary"],
              ["secondary", "Secondary"],
              ["bg", "Canvas"],
              ["surface", "Panels"],
              ["action", "Main actions"],
            ] as const).map(([key, label]) => (
              <label key={key} className="field-label">
                {label}
                <input
                  className="color-input"
                  type="color"
                  value={theme[key]}
                  onChange={(event) => onThemeChange({ [key]: event.target.value })}
                  data-testid={`theme-${key}-input`}
                />
              </label>
            ))}
            <label className="field-label">
              Radius ({theme.radius}px)
              <input
                type="range"
                min={0}
                max={24}
                value={theme.radius}
                onChange={(e) => onThemeChange({ radius: Number(e.target.value) })}
              />
            </label>
          </div>
          <label className="field-label">
            Glass opacity ({theme.glass.toFixed(2)})
            <input
              type="range"
              min={0.5}
              max={1}
              step={0.02}
              value={theme.glass}
              onChange={(e) => onThemeChange({ glass: Number(e.target.value) })}
            />
          </label>
        </section>

        <section className="inspector-block">
          <h3>Demo sign-in</h3>
          <div className="kv-list">
            <div className="kv-row">
              <span>Iframe auth</span>
              <strong data-testid="embed-auth-status">
                {embedAuthState.authenticated
                  ? `Authenticated (${embedAuthState.subject ?? "no subject"})`
                  : "Signed out"}
              </strong>
            </div>
            <div className="kv-row">
              <span>SSO provider</span>
              <strong>{connection.ssoProvider?.enabled ? connection.ssoProvider.label : "Not registered"}</strong>
            </div>
          </div>
          <div className="inspector-session-actions" ref={sessionActionsRef} />
        </section>

        <section className="inspector-block">
          <div className="block-head">
            <h3>Embed snippet</h3>
            <button type="button" className="tonal-btn compact" onClick={copySnippet}>
              <Copy size={12} /> {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <pre className="code-block">{snippet}</pre>
        </section>

        <section className="inspector-block">
          <h3>Bridge traffic</h3>
          {messageLog.length === 0 ? (
            <div className="muted-note">Open a competition to inspect live bridge messages.</div>
          ) : (
            <div className="log-list" data-testid="bridge-log">
              {messageLog.slice(0, 8).map((entry) => (
                <div key={entry.id} className="log-row">
                  <div className="log-row-head">
                    <span>{entry.direction}</span>
                    <code>{entry.type}</code>
                  </div>
                  <pre className="code-block compact">{JSON.stringify(entry.payload)}</pre>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  )
}
