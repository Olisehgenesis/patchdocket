/**
 * Thin HTTP client for the PatchDocket API (the existing `@patchproof/api`
 * Fastify service). This is the only place the MCP server talks to the
 * outside world beyond stdio: every tool call is a bounded HTTP request to
 * this API, never a shell command, a raw database query, or an arbitrary
 * file-system walk performed by the MCP process itself.
 */
import type {
  AnalyzeIngestedPatchRequest,
  AnalyzePatchRequest,
  HealthResponse,
  IngestRepositoryRequest,
  IngestRepositoryResponse,
  PatchAnalysis,
} from "@patchproof/shared";

export interface ContextPackRequest extends AnalyzePatchRequest {
  format?: "json" | "markdown";
  maxCharacters?: number;
  maxTokens?: number;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/**
 * Raised for any failure talking to the PatchDocket API: a non-2xx response
 * (with the API's own error code/message/details surfaced verbatim), a
 * network failure, or a request that timed out. Tool handlers catch this
 * explicitly and turn it into an `isError` tool result rather than letting
 * it bubble up as an opaque protocol-level failure.
 */
export class PatchDocketApiError extends Error {
  constructor(
    readonly kind: "http" | "network" | "timeout",
    message: string,
    readonly statusCode?: number,
    readonly code?: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "PatchDocketApiError";
  }
}

export interface ApiClientOptions {
  /** Base URL of the PatchDocket API. Defaults to PATCHDOCKET_API_URL or http://127.0.0.1:3001. */
  baseUrl?: string;
  /** Request timeout in milliseconds. Defaults to PATCHDOCKET_API_TIMEOUT_MS or 30000. */
  timeoutMs?: number;
  /** Injectable fetch implementation, primarily for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export function defaultApiBaseUrl(): string {
  const configured = process.env.PATCHDOCKET_API_URL?.trim();
  return configured && configured.length > 0 ? configured : "http://127.0.0.1:3001";
}

function defaultTimeoutMs(): number {
  const raw = process.env.PATCHDOCKET_API_TIMEOUT_MS;
  const parsed = raw === undefined ? NaN : Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 30_000;
}

export class PatchDocketApiClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? defaultApiBaseUrl()).replace(/\/+$/u, "");
    this.timeoutMs = options.timeoutMs ?? defaultTimeoutMs();
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async health(): Promise<HealthResponse> {
    return this.request<HealthResponse>("GET", "/health");
  }

  async ingestRepository(body: IngestRepositoryRequest): Promise<IngestRepositoryResponse> {
    return this.request<IngestRepositoryResponse>("POST", "/v1/repositories/ingest", body);
  }

  async analyzePatch(body: AnalyzePatchRequest): Promise<PatchAnalysis> {
    return this.request<PatchAnalysis>("POST", "/v1/patches/analyze", body);
  }

  async analyzeIngestedPatch(body: AnalyzeIngestedPatchRequest): Promise<PatchAnalysis> {
    return this.request<PatchAnalysis>("POST", "/v1/patches/analyze-ingested", body);
  }

  /** Returns the raw response text (JSON or Markdown, per `body.format`) and its content type. */
  async buildContextPack(body: ContextPackRequest): Promise<{ text: string; contentType: string }> {
    return this.requestText("POST", "/v1/context-pack", body);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const { text } = await this.requestText(method, path, body);
    return text.length === 0 ? (undefined as T) : (JSON.parse(text) as T);
  }

  private async requestText(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ text: string; contentType: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        signal: controller.signal,
        ...(body === undefined
          ? {}
          : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
      const contentType = response.headers.get("content-type") ?? "";
      const text = await response.text();
      if (!response.ok) {
        const parsed = parseErrorBody(text);
        throw new PatchDocketApiError(
          "http",
          parsed?.error.message ?? `PatchDocket API request to ${path} failed with status ${response.status}`,
          response.status,
          parsed?.error.code,
          parsed?.error.details,
        );
      }
      return { text, contentType };
    } catch (error) {
      if (error instanceof PatchDocketApiError) {
        throw error;
      }
      if (controller.signal.aborted) {
        throw new PatchDocketApiError(
          "timeout",
          `Request to ${path} timed out after ${this.timeoutMs}ms`,
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new PatchDocketApiError(
        "network",
        `Could not reach the PatchDocket API at ${this.baseUrl}${path}: ${message}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

function parseErrorBody(text: string): ApiErrorBody | undefined {
  if (text.trim().length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "error" in parsed &&
      typeof (parsed as { error: unknown }).error === "object"
    ) {
      return parsed as ApiErrorBody;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
