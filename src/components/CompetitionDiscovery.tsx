import { ChevronRight, Search, Trophy } from "lucide-react"
import type { LinkedOrganization, PartnerCompetitionSummary } from "../shared/types"

interface CompetitionDiscoveryProps {
  connected: boolean
  loading: boolean
  error: string | null
  competitions: PartnerCompetitionSummary[]
  search: string
  onSearchChange: (value: string) => void
  orgFilter: string
  onOrgFilterChange: (value: string) => void
  linkedOrganizations: LinkedOrganization[]
  ownOrgKey: string | null
  ownOrgName: string | null
  onSelectCompetition: (competition: PartnerCompetitionSummary) => void
}

export function CompetitionDiscovery({
  connected,
  loading,
  error,
  competitions,
  search,
  onSearchChange,
  orgFilter,
  onOrgFilterChange,
  linkedOrganizations,
  ownOrgKey,
  ownOrgName,
  onSelectCompetition,
}: CompetitionDiscoveryProps) {
  if (!connected) {
    return (
      <div className="empty-state" data-testid="discovery-disconnected">
        <Trophy size={32} className="muted-icon" />
        <h2>Connect a Rally Cry sandbox</h2>
        <p>
          Paste an <code>rc_connect_</code> setup code above to verify credentials, register your
          origin and OIDC issuer, and list linked tournaments.
        </p>
      </div>
    )
  }

  const orgOptions: { key: string; label: string }[] = [
    ...(ownOrgKey ? [{ key: ownOrgKey, label: ownOrgName ?? ownOrgKey }] : []),
    ...linkedOrganizations
      .filter((org): org is LinkedOrganization & { key: string } => Boolean(org.key))
      .map((org) => ({ key: org.key, label: org.name ?? org.key })),
  ]

  return (
    <div className="discovery-view">
      <div className="section-header">
        <div>
          <h1 className="section-title">Competitions</h1>
          <p className="section-subtitle">
            Fetched live from <code>/developer/v1/competitions</code> across your linked organizations.
          </p>
        </div>
        <div className="filter-bar">
          <div className="search-wrap">
            <Search size={14} className="search-icon" />
            <input
              className="search-input"
              type="search"
              placeholder="Search competitions"
              data-testid="discovery-search"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>
        </div>
      </div>

      {orgOptions.length > 0 ? (
        <div className="chip-row">
          <button
            className={`chip${orgFilter === "" ? " active" : ""}`}
            onClick={() => onOrgFilterChange("")}
            data-testid="org-filter-all"
          >
            All linked organizations
          </button>
          {orgOptions.map((org) => (
            <button
              key={org.key}
              className={`chip${orgFilter === org.key ? " active" : ""}`}
              onClick={() => onOrgFilterChange(org.key)}
              data-testid={`org-filter-${org.key}`}
            >
              {org.label}
            </button>
          ))}
        </div>
      ) : null}

      {error ? (
        <div className="error-banner" role="alert">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="comp-grid">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="comp-tile skeleton" />
          ))}
        </div>
      ) : competitions.length === 0 ? (
        <div className="empty-state">
          <p>No active listed competitions matched your filter.</p>
        </div>
      ) : (
        <div className="comp-grid" data-testid="competition-list">
          {competitions.map((comp) => (
            <button
              key={comp.id}
              type="button"
              className="comp-tile"
              data-testid={`comp-card-${String(comp.id)}`}
              onClick={() => onSelectCompetition(comp)}
            >
              <div className="comp-tile-top">
                <span className="pill">{comp.organizationName ?? comp.organizationKey ?? "Org"}</span>
                <span className="pill subtle">{comp.state}</span>
              </div>
              <div className="comp-tile-title">{comp.name ?? `Competition #${String(comp.id)}`}</div>
              {comp.game?.name ? <div className="comp-tile-meta">{comp.game.name}</div> : null}
              <div className="comp-tile-footer">
                <span>Open single-page embed</span>
                <ChevronRight size={15} />
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
