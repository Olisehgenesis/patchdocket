import type { AnalyzePatchRequest, PatchAnalysis } from "@patchproof/shared";
import { demoAnalysis, demoRequest } from "./demo";

export type DataSource = "api" | "demo" | "fallback";

export interface AnalysisResult {
  analysis: PatchAnalysis;
  request: AnalyzePatchRequest;
  source: DataSource;
}

const mode = import.meta.env.VITE_PATCHDOCKET_API_MODE
  ?? import.meta.env.VITE_PATCHPROOF_API_MODE
  ?? "auto";
const apiUrl = (
  import.meta.env.VITE_PATCHDOCKET_API_URL
  ?? import.meta.env.VITE_PATCHPROOF_API_URL
)?.replace(/\/$/, "");
const analyzePath = import.meta.env.VITE_PATCHDOCKET_ANALYZE_PATH
  ?? import.meta.env.VITE_PATCHPROOF_ANALYZE_PATH
  ?? "/patches/analyze";
const contextPackPath = import.meta.env.VITE_PATCHDOCKET_CONTEXT_PACK_PATH
  ?? import.meta.env.VITE_PATCHPROOF_CONTEXT_PACK_PATH
  ?? "/v1/context-pack";

async function analyzeWithApi(request: AnalyzePatchRequest): Promise<PatchAnalysis> {
  if (!apiUrl) {
    throw new Error("VITE_PATCHDOCKET_API_URL is required when API mode is enabled.");
  }

  const response = await fetch(`${apiUrl}${analyzePath}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request)
  });

  if (!response.ok) {
    throw new Error(`Patch analysis failed with HTTP ${response.status}.`);
  }

  return (await response.json()) as PatchAnalysis;
}

export async function loadAnalysis(request = demoRequest): Promise<AnalysisResult> {
  if (mode === "demo") {
    return { analysis: demoAnalysis, request, source: "demo" };
  }

  try {
    const analysis = await analyzeWithApi(request);
    return { analysis, request, source: "api" };
  } catch (error) {
    if (mode === "api") {
      throw error;
    }
    return { analysis: demoAnalysis, request, source: "fallback" };
  }
}

export type ContextPackFormat = "json" | "markdown";

export interface ContextPackFetchResult {
  format: ContextPackFormat;
  content: string;
  contentType: string;
  /** Raw ETag response header, e.g. `"sha256-<hash>"`, when the server (and CORS policy) exposes it. */
  etag: string | null;
}

/** True only when this build is configured to reach a live PatchDocket API — a prerequisite for fetching a real (non-fabricated) context pack. */
export function isLiveApiConfigured(): boolean {
  return mode !== "demo" && Boolean(apiUrl);
}

export async function fetchContextPack(
  request: AnalyzePatchRequest,
  format: ContextPackFormat,
  analysisId: string
): Promise<ContextPackFetchResult> {
  if (!apiUrl) {
    throw new Error("VITE_PATCHDOCKET_API_URL is required to fetch a live context pack.");
  }

  const response = await fetch(`${apiUrl}${contextPackPath}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...request, format, analysisId })
  });

  if (!response.ok) {
    throw new Error(`Context pack request failed with HTTP ${response.status}.`);
  }

  const content = await response.text();
  return {
    format,
    content,
    contentType:
      response.headers.get("content-type") ??
      (format === "markdown" ? "text/markdown; charset=utf-8" : "application/json; charset=utf-8"),
    etag: response.headers.get("etag")
  };
}
