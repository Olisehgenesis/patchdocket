import { useMemo, useState } from "react";
import type { AnalyzePatchRequest } from "@patchproof/shared";
import { fetchContextPack, type ContextPackFormat, type DataSource } from "../api";
import { Icon } from "./Icon";

type PackStatus = "idle" | "loading" | "ready" | "error";

interface PackState {
  status: PackStatus;
  format: ContextPackFormat;
  content?: string;
  etag?: string | null;
  error?: string;
}

const FILE_EXTENSION: Record<ContextPackFormat, string> = { json: "json", markdown: "md" };
const MIME_TYPE: Record<ContextPackFormat, string> = {
  json: "application/json",
  markdown: "text/markdown"
};

function parsePackHash(state: PackState): string | null {
  if (!state.content) return null;
  if (state.etag) return state.etag.replace(/^W\//, "").replace(/^"|"$/g, "").replace(/^sha256-/, "");
  if (state.format === "json") {
    try {
      const parsed = JSON.parse(state.content) as { packHash?: unknown };
      return typeof parsed.packHash === "string" ? parsed.packHash : null;
    } catch {
      return null;
    }
  }
  return state.content.match(/Pack hash:\s*`([0-9a-f]+)`/)?.[1] ?? null;
}

/**
 * Lets a judge request and export the live, deterministic context pack for the patch currently on
 * screen. Only enabled when `source` is `"api"` — i.e. the analysis actually came from a connected
 * PatchDocket API — because a demo/fallback analysis has no corresponding live pack to fetch, and
 * fabricating one here would misrepresent it as real, hash-verifiable evidence.
 */
export function ContextPackAction({
  request,
  analysisId,
  source
}: {
  request: AnalyzePatchRequest;
  analysisId: string;
  source: DataSource;
}) {
  const [state, setState] = useState<PackState>({ status: "idle", format: "json" });
  const [copied, setCopied] = useState(false);
  const available = source === "api";
  const hash = useMemo(() => parsePackHash(state), [state]);

  async function generate(format: ContextPackFormat) {
    setState({ status: "loading", format });
    try {
      const result = await fetchContextPack(request, format, analysisId);
      setState({ status: "ready", format, content: result.content, etag: result.etag });
    } catch (error) {
      setState({
        status: "error",
        format,
        error: error instanceof Error ? error.message : "Context pack request failed."
      });
    }
  }

  async function copyContent() {
    if (!state.content) return;
    await navigator.clipboard.writeText(state.content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  function downloadContent() {
    if (!state.content) return;
    const blob = new Blob([state.content], { type: MIME_TYPE[state.format] });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `patchdocket-context-pack.${FILE_EXTENSION[state.format]}`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="context-pack" aria-label="Live context pack export">
      <div className="context-pack__head">
        <h2>Deterministic context pack</h2>
        <p>Export the exact, hash-verifiable evidence bundle backing this patch review.</p>
      </div>

      {!available ? (
        <p className="context-pack__notice" role="note">
          Live context pack unavailable — this review is showing {source === "demo" ? "bundled demo" : "fallback demo"}{" "}
          data, not a connected repository. Set <code>VITE_PATCHDOCKET_API_URL</code> (and{" "}
          <code>VITE_PATCHDOCKET_API_MODE=api</code> or <code>auto</code>) to export the real, current pack.
        </p>
      ) : (
        <>
          <div className="context-pack__actions">
            <button
              type="button"
              onClick={() => void generate("json")}
              disabled={state.status === "loading"}
              aria-pressed={state.format === "json" && state.status === "ready"}
            >
              {state.status === "loading" && state.format === "json" ? "Building JSON…" : "Get JSON pack"}
            </button>
            <button
              type="button"
              onClick={() => void generate("markdown")}
              disabled={state.status === "loading"}
              aria-pressed={state.format === "markdown" && state.status === "ready"}
            >
              {state.status === "loading" && state.format === "markdown" ? "Building Markdown…" : "Get Markdown pack"}
            </button>
            {state.status === "ready" && (
              <>
                <button type="button" onClick={() => void copyContent()}>
                  <Icon name={copied ? "check" : "copy"} />
                  <span>{copied ? "Copied" : "Copy"}</span>
                </button>
                <button type="button" onClick={downloadContent}>
                  <Icon name="download" />
                  <span>Download</span>
                </button>
              </>
            )}
          </div>

          {state.status === "error" && (
            <p className="context-pack__error" role="alert">
              {state.error}
            </p>
          )}

          {state.status === "ready" && (
            <div className="context-pack__result">
              <div className="context-pack__hash">
                <span>Pack hash{state.etag ? " (ETag)" : ""}</span>
                <code>{hash ?? "unavailable"}</code>
              </div>
              <pre className="context-pack__preview" aria-label={`${state.format} context pack preview`}>
                {state.content}
              </pre>
            </div>
          )}
        </>
      )}
    </section>
  );
}
