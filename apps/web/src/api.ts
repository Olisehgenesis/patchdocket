import type { AnalyzePatchRequest, PatchAnalysis } from "@patchproof/shared";
import { demoAnalysis, demoRequest } from "./demo";

export type DataSource = "api" | "demo" | "fallback";

export interface AnalysisResult {
  analysis: PatchAnalysis;
  request: AnalyzePatchRequest;
  source: DataSource;
}

const mode = import.meta.env.VITE_PATCHPROOF_API_MODE ?? "auto";
const apiUrl = import.meta.env.VITE_PATCHPROOF_API_URL?.replace(/\/$/, "");
const analyzePath = import.meta.env.VITE_PATCHPROOF_ANALYZE_PATH ?? "/patches/analyze";

async function analyzeWithApi(request: AnalyzePatchRequest): Promise<PatchAnalysis> {
  if (!apiUrl) {
    throw new Error("VITE_PATCHPROOF_API_URL is required when API mode is enabled.");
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
