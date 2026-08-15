import { useEffect, useMemo, useState } from "react";
import type {
  ContextObligation,
  PatchAnalysis,
  SourceLocation,
  TestObligation
} from "@patchproof/shared";
import { loadAnalysis, type AnalysisResult } from "./api";
import { changedSymbolDetails, demoRequest } from "./demo";
import { Icon } from "./components/Icon";
import { EvidenceStrip } from "./components/EvidenceStrip";
import { ContextPackAction } from "./components/ContextPackAction";
import { computeCoverage } from "./lib/coverage";

type DetailTab = "context" | "tests";

const formatNumber = new Intl.NumberFormat("en-US");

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

type DiffLineType = "context" | "added" | "removed";

interface DiffDetail {
  label: string;
  signature: string;
  status: "supported" | "unsupported";
  additions: number;
  deletions: number;
  diff: ReadonlyArray<{ type: DiffLineType; number: number; content: string }>;
}

function liveDiffDetail(
  unifiedDiff: string,
  path: string,
  label: string,
  status: DiffDetail["status"]
): DiffDetail | undefined {
  let matchesFile = false;
  let oldLine = 0;
  let newLine = 0;
  const diff: Array<{ type: DiffLineType; number: number; content: string }> = [];

  for (const line of unifiedDiff.split(/\r?\n/u)) {
    if (line.startsWith("diff --git ")) {
      matchesFile = false;
      continue;
    }
    if (line.startsWith("+++ ")) {
      const changedPath = line.slice(4).replace(/^b\//u, "");
      matchesFile = changedPath === path;
      continue;
    }
    if (!matchesFile) continue;
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (line.startsWith("+")) {
      diff.push({ type: "added", number: newLine, content: line.slice(1) });
      newLine += 1;
    } else if (line.startsWith("-")) {
      diff.push({ type: "removed", number: oldLine, content: line.slice(1) });
      oldLine += 1;
    } else if (line.startsWith(" ")) {
      diff.push({ type: "context", number: newLine, content: line.slice(1) });
      oldLine += 1;
      newLine += 1;
    }
  }

  if (diff.length === 0) return undefined;
  return {
    label,
    signature: label,
    status,
    additions: diff.filter((line) => line.type === "added").length,
    deletions: diff.filter((line) => line.type === "removed").length,
    diff
  };
}

function DiffPanel({
  analysis,
  unifiedDiff,
  selectedSymbol,
  onSelect
}: {
  analysis: PatchAnalysis;
  unifiedDiff: string;
  selectedSymbol: string;
  onSelect: (symbolId: string) => void;
}) {
  const selected = analysis.changedSymbols.find((symbol) => symbol.symbolId === selectedSymbol);
  const selectedNode = [...analysis.context, ...analysis.tests]
    .flatMap((obligation) => obligation.path.nodes)
    .find((node) => node.id === selectedSymbol);
  const selectedUnsupported = selected !== undefined && analysis.unsupportedChanges.some(
    (change) => change.path === selected.location.path
      && change.startLine <= selected.location.endLine
      && change.endLine >= selected.location.startLine
  );
  const detail: DiffDetail | undefined =
    changedSymbolDetails[selectedSymbol as keyof typeof changedSymbolDetails]
    ?? (selected === undefined
      ? undefined
      : liveDiffDetail(
          unifiedDiff,
          selected.location.path,
          selectedNode?.label ?? selected.location.path.split("/").at(-1) ?? selected.symbolId,
          selectedUnsupported ? "unsupported" : "supported"
        ));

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
          const parsed = item ?? liveDiffDetail(
            unifiedDiff,
            symbol.location.path,
            observedNode?.label ?? symbol.location.path.split("/").at(-1) ?? symbol.symbolId,
            unsupported ? "unsupported" : "supported"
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
                <span className="delta">+{parsed?.additions ?? 0} −{parsed?.deletions ?? 0}</span>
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
        <div><dt>Unsupported ranges</dt><dd className={analysis.unsupportedChanges.length ? "metric-warn" : ""}>{analysis.unsupportedChanges.length}</dd></div>
      </dl>
    </section>
  );
}

function ReadingGuide() {
  const [open, setOpen] = useState(true);
  return (
    <section className={`reading-guide ${open ? "reading-guide--open" : ""}`} aria-labelledby="reading-guide-title">
      <button
        type="button"
        className="reading-guide__toggle"
        aria-expanded={open}
        aria-controls="reading-guide-body"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="reading-guide__stamp">Start here</span>
        <span>
          <strong id="reading-guide-title">How to read this patch review</strong>
          <small>Three steps from changed code to an evidence-backed action.</small>
        </span>
        <span className="reading-guide__disclosure">{open ? "Hide guide" : "Show guide"}</span>
      </button>
      {open && (
        <div className="reading-guide__body" id="reading-guide-body">
          <article>
            <span className="reading-guide__number">01</span>
            <div>
              <h2>Inspect the patch</h2>
              <p>Select a symbol under <strong>Patch surface</strong>. Red lines were removed; green lines were added.</p>
            </div>
          </article>
          <article>
            <span className="reading-guide__number">02</span>
            <div>
              <h2>Follow what it can affect</h2>
              <p><strong>Context owed</strong> lists connected callers, files, and entrypoints. Expand any row to inspect its HydraDB path.</p>
            </div>
          </article>
          <article>
            <span className="reading-guide__number">03</span>
            <div>
              <h2>Take the review with you</h2>
              <p>Open <strong>Tests owed</strong> for graph-linked test candidates, then export the same evidence as a context pack.</p>
            </div>
          </article>
          <p className="reading-guide__note">
            Confidence measures the strength of the graph path—not the probability that the patch is correct.
          </p>
        </div>
      )}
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

  const coverage = useMemo(
    () => (result ? computeCoverage(result.analysis) : null),
    [result]
  );

  if (error) {
    return (
      <main className="center-state">
        <span className="brand-mark">P/D</span>
        <h1>Analysis could not start.</h1>
        <p>{error}</p>
        <p>Check <code>VITE_PATCHDOCKET_API_URL</code>, or set <code>VITE_PATCHDOCKET_API_MODE=demo</code>.</p>
      </main>
    );
  }

  if (!result) {
    return (
      <main className="center-state" aria-live="polite">
        <span className="brand-mark brand-mark--loading">P/D</span>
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
        <a className="brand" href="/" aria-label="PatchDocket home">
          <span className="brand-mark">P/D</span>
          <span>PatchDocket</span>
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
          <div
            className="coverage-seal"
            aria-label={
              coverage && coverage.percent !== null
                ? `${coverage.percent}% of changed symbols traced (${coverage.tracedCount} of ${coverage.totalCount})`
                : "No changed symbols to trace"
            }
          >
            {coverage && coverage.percent !== null ? (
              <span>{coverage.percent}<sup>%</sup></span>
            ) : (
              <span className="coverage-seal__empty">—</span>
            )}
            <small>
              {coverage && coverage.percent !== null
                ? `${coverage.tracedCount}/${coverage.totalCount} traced`
                : "no changed symbols"}
            </small>
          </div>
        </section>

        <ReadingGuide />

        <div className="workspace">
          <DiffPanel
            analysis={analysis}
            unifiedDiff={result.request.unifiedDiff}
            selectedSymbol={selectedSymbol}
            onSelect={setSelectedSymbol}
          />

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

        <ContextPackAction
          request={result.request}
          analysisId={analysis.analysisId}
          source={result.source}
        />

        <Metrics result={result} />
      </main>
      <footer>
        <span>No path, no claim.</span>
        <span>TypeScript static analysis · bounded depth {demoRequest.maxDepth}</span>
      </footer>
    </div>
  );
}
