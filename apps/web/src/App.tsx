import { useEffect, useMemo, useState } from "react";
import type {
  ContextObligation,
  EvidencePath,
  PatchAnalysis,
  SourceLocation,
  TestObligation
} from "@patchproof/shared";
import { loadAnalysis, type AnalysisResult } from "./api";
import { changedSymbolDetails, demoRequest } from "./demo";

type DetailTab = "context" | "tests";

const formatNumber = new Intl.NumberFormat("en-US");

function Icon({ name }: { name: "branch" | "check" | "copy" | "pin" | "spark" }) {
  const paths = {
    branch: <path d="M6 3v10a4 4 0 0 0 4 4h5m0 0-3-3m3 3-3 3M6 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />,
    check: <path d="m4 10 4 4 8-9" />,
    copy: <><rect x="7" y="7" width="10" height="10" rx="2" /><path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" /></>,
    pin: <><path d="M12 21s6-5.1 6-11a6 6 0 1 0-12 0c0 5.9 6 11 6 11Z" /><circle cx="12" cy="10" r="2" /></>,
    spark: <path d="m12 2 1.5 5.5L19 9l-5.5 1.5L12 16l-1.5-5.5L5 9l5.5-1.5L12 2Z" />
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24">{paths[name]}</svg>;
}

function Location({ location }: { location?: SourceLocation }) {
  if (!location) return null;
  return (
    <span className="location">
      <Icon name="pin" />
      {location.path}:{location.startLine}
      {location.endLine !== location.startLine ? `–${location.endLine}` : ""}
    </span>
  );
}

function Confidence({ value }: { value: number }) {
  const percent = Math.round(value * 100);
  return (
    <span className="confidence" aria-label={`${percent}% confidence`}>
      <span className="confidence__meter">
        <span style={{ width: `${percent}%` }} />
      </span>
      {percent}%
    </span>
  );
}

function EvidenceStrip({ path }: { path: EvidencePath }) {
  return (
    <div className="evidence-strip" aria-label={`Evidence path: ${path.reason}`}>
      {path.nodes.map((node, index) => (
        <div className="evidence-step" key={node.id}>
          <span className={`node-mark node-mark--${node.kind}`}>{index + 1}</span>
          <span>
            <strong>{node.label}</strong>
            <small>{index === 0 ? "changed" : path.edges[index - 1]?.kind.toLowerCase().replace("_", " ")}</small>
          </span>
          {index < path.nodes.length - 1 && <span className="evidence-link" aria-hidden="true" />}
        </div>
      ))}
    </div>
  );
}

function ObligationCard({
  item,
  rank
}: {
  item: ContextObligation;
  rank: number;
}) {
  const [expanded, setExpanded] = useState(rank === 1);
  return (
    <article className={`obligation ${expanded ? "obligation--open" : ""}`}>
      <button
        className="obligation__summary"
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="rank">{rank.toString().padStart(2, "0")}</span>
        <span className="obligation__main">
          <strong>{item.node.label}</strong>
          <span>{item.reason}</span>
        </span>
        <Confidence value={item.score} />
        <span className="disclosure" aria-hidden="true">⌄</span>
      </button>
      {expanded && (
        <div className="obligation__evidence">
          <div className="proof-caption">
            <span>Source-backed path</span>
            <Location location={item.node.location} />
          </div>
          <EvidenceStrip path={item.path} />
        </div>
      )}
    </article>
  );
}

function TestCard({ test }: { test: TestObligation }) {
  const [copied, setCopied] = useState(false);

  async function copyCommand() {
    await navigator.clipboard.writeText(test.command);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <article className="test-card">
      <div className="test-card__heading">
        <span className="test-check"><Icon name="check" /></span>
        <div>
          <h3>{test.test.label}</h3>
          <p>{test.reason}</p>
        </div>
        <Confidence value={test.path.score} />
      </div>
      <Location location={test.test.location} />
      <div className="command">
        <code>{test.command}</code>
        <button type="button" onClick={copyCommand} aria-label={`Copy command for ${test.test.label}`}>
          <Icon name={copied ? "check" : "copy"} />
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <EvidenceStrip path={test.path} />
    </article>
  );
}

function DiffPanel({
  analysis,
  selectedSymbol,
  onSelect
}: {
  analysis: PatchAnalysis;
  selectedSymbol: string;
  onSelect: (symbolId: string) => void;
}) {
  const detail = changedSymbolDetails[selectedSymbol as keyof typeof changedSymbolDetails];

  return (
    <aside className="diff-panel" aria-label="Changed symbols">
      <div className="panel-kicker">
        <span>Patch surface</span>
        <span>{analysis.changedSymbols.length} symbols</span>
      </div>
      <div className="symbol-list" role="list">
        {analysis.changedSymbols.map((symbol) => {
          const item = changedSymbolDetails[symbol.symbolId as keyof typeof changedSymbolDetails];
          const observedNode = [...analysis.context, ...analysis.tests]
            .flatMap((obligation) => obligation.path.nodes)
            .find((node) => node.id === symbol.symbolId);
          const unsupported = analysis.unsupportedChanges.some(
            (change) => change.path === symbol.location.path && change.startLine === symbol.location.startLine
          );
          return (
            <div key={symbol.symbolId} role="listitem">
              <button
                type="button"
                className={`symbol ${selectedSymbol === symbol.symbolId ? "symbol--active" : ""}`}
                onClick={() => onSelect(symbol.symbolId)}
              >
                <span className={`status-dot ${unsupported ? "status-dot--unsupported" : ""}`} />
                <span>
                  <strong>
                    {item?.label
                      ?? observedNode?.label
                      ?? symbol.location.path.split("/").at(-1)
                      ?? symbol.symbolId}
                  </strong>
                  <small>{symbol.location.path}</small>
                </span>
                <span className="delta">+{item?.additions ?? 0} −{item?.deletions ?? 0}</span>
              </button>
            </div>
          );
        })}
      </div>
      {detail && (
        <div className="diff">
          <div className="diff__head">
            <span>{detail.signature}</span>
            <span className={`state state--${detail.status}`}>
              {detail.status === "supported" ? "traced" : "unsupported"}
            </span>
          </div>
          <div className="diff__code" aria-label={`Diff for ${detail.label}`}>
            {detail.diff.map((line, index) => (
              <div className={`code-line code-line--${line.type}`} key={`${line.number}-${index}`}>
                <span>{line.type === "added" ? "+" : line.type === "removed" ? "−" : " "}</span>
                <span>{line.number}</span>
                <code>{line.content}</code>
              </div>
            ))}
          </div>
          {detail.status === "unsupported" && (
            <div className="unsupported-note">
              <strong>No claim made</strong>
              <p>Runtime module selection cannot be resolved statically. Review this adapter boundary manually.</p>
              <Location location={analysis.unsupportedChanges[0]} />
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

function Metrics({ result }: { result: AnalysisResult }) {
  const { analysis, source } = result;
  return (
    <section className="metrics" aria-label="Analysis metrics">
      <div className="metrics__stamp">
        <Icon name="spark" />
        <span>
          <strong>{source === "api" ? "Live analysis" : source === "fallback" ? "Demo fallback" : "Demo analysis"}</strong>
          <small>{analysis.metrics.durationMs} ms traversal</small>
        </span>
      </div>
      <dl>
        <div><dt>Graph facts</dt><dd>{formatNumber.format(analysis.metrics.graphNodeCount)}</dd></div>
        <div><dt>Relationships</dt><dd>{formatNumber.format(analysis.metrics.graphEdgeCount)}</dd></div>
        <div><dt>Max depth</dt><dd>{demoRequest.maxDepth}</dd></div>
        <div><dt>Unresolved</dt><dd className={analysis.unsupportedChanges.length ? "metric-warn" : ""}>{analysis.unsupportedChanges.length}</dd></div>
      </dl>
    </section>
  );
}

export function App() {
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<DetailTab>("context");
  const [selectedSymbol, setSelectedSymbol] = useState<string>("");

  useEffect(() => {
    let active = true;
    loadAnalysis()
      .then((next) => {
        if (!active) return;
        setResult(next);
        setSelectedSymbol(next.analysis.changedSymbols[0]?.symbolId ?? "");
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Patch analysis failed.");
      });
    return () => {
      active = false;
    };
  }, []);

  const coverage = useMemo(() => {
    if (!result) return 0;
    const supported = result.analysis.changedSymbols.length - result.analysis.unsupportedChanges.length;
    return Math.round((supported / result.analysis.changedSymbols.length) * 100);
  }, [result]);

  if (error) {
    return (
      <main className="center-state">
        <span className="brand-mark">P/P</span>
        <h1>Analysis could not start.</h1>
        <p>{error}</p>
        <p>Check <code>VITE_PATCHPROOF_API_URL</code>, or set <code>VITE_PATCHPROOF_API_MODE=demo</code>.</p>
      </main>
    );
  }

  if (!result) {
    return (
      <main className="center-state" aria-live="polite">
        <span className="brand-mark brand-mark--loading">P/P</span>
        <p>Tracing patch obligations…</p>
      </main>
    );
  }

  const { analysis } = result;
  const repositoryName = result.request.repositoryPath.split("/").filter(Boolean).at(-1)
    ?? analysis.repositoryId;
  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="PatchProof home">
          <span className="brand-mark">P/P</span>
          <span>PatchProof</span>
        </a>
        <div className="repository">
          <Icon name="branch" />
          <span>
            <strong>{repositoryName}</strong>
            <small>{result.source === "api" ? "live HydraDB analysis" : "bundled demonstration"}</small>
          </span>
          <code>{analysis.revision}</code>
        </div>
        <div className="run-status">
          <span className="pulse" />
          Analysis complete
        </div>
      </header>

      <main>
        <section className="review-heading">
          <div>
            <p className="eyebrow">Patch contract / {analysis.analysisId}</p>
            <h1>Review what this patch <em>owes.</em></h1>
            <p className="lede">
              {analysis.unsupportedChanges.length > 0
                ? "Every claim below resolves to source. Unsupported runtime edges remain deliberately unclaimed."
                : "Every claim below resolves to a source-backed graph path."}
            </p>
          </div>
          <div className="coverage-seal" aria-label={`${coverage}% of changed symbols traced`}>
            <span>{coverage}<sup>%</sup></span>
            <small>symbols traced</small>
          </div>
        </section>

        <div className="workspace">
          <DiffPanel analysis={analysis} selectedSymbol={selectedSymbol} onSelect={setSelectedSymbol} />

          <section className="obligations-panel">
            <div className="tabs" role="tablist" aria-label="Patch obligations">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "context"}
                onClick={() => setTab("context")}
              >
                Context owed <span>{analysis.context.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "tests"}
                onClick={() => setTab("tests")}
              >
                Tests owed <span>{analysis.tests.length}</span>
              </button>
            </div>

            {tab === "context" ? (
              <div className="obligation-list" role="tabpanel">
                <div className="section-intro">
                  <div>
                    <h2>Read these before approving</h2>
                    <p>Ranked by reachability, edge confidence, and proximity to the changed symbol.</p>
                  </div>
                  <span className="legend"><i /> source-backed</span>
                </div>
                {analysis.context.map((item, index) => (
                  <ObligationCard key={item.node.id} item={item} rank={index + 1} />
                ))}
              </div>
            ) : (
              <div className="test-list" role="tabpanel">
                <div className="section-intro">
                  <div>
                    <h2>Run the smallest defensible set</h2>
                    <p>Each command covers an affected entrypoint through an inspectable path.</p>
                  </div>
                </div>
                {analysis.tests.map((test) => <TestCard key={test.test.id} test={test} />)}
              </div>
            )}
          </section>
        </div>

        <Metrics result={result} />
      </main>
      <footer>
        <span>No path, no claim.</span>
        <span>TypeScript static analysis · bounded depth {demoRequest.maxDepth}</span>
      </footer>
    </div>
  );
}
