import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnalyzePatchRequest } from "@patchproof/shared";
import { ContextPackAction } from "./ContextPackAction";
import { fetchContextPack } from "../api";

vi.mock("../api", () => ({ fetchContextPack: vi.fn() }));

const mockedFetchContextPack = vi.mocked(fetchContextPack);

const request: AnalyzePatchRequest = {
  repositoryPath: "/repo",
  revision: "rev1",
  unifiedDiff: "diff --git a/a b/a"
};

describe("ContextPackAction", () => {
  beforeEach(() => {
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) }
    });
    mockedFetchContextPack.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("disables live export and explains why in demo mode instead of fabricating a pack", () => {
    render(<ContextPackAction request={request} analysisId="analysis-1" source="demo" />);

    expect(
      screen.getByText(/Live context pack unavailable — this review is showing bundled demo data/)
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Get JSON pack/ })).not.toBeInTheDocument();
    expect(mockedFetchContextPack).not.toHaveBeenCalled();
  });

  it("disables live export and explains why in fallback mode", () => {
    render(<ContextPackAction request={request} analysisId="analysis-1" source="fallback" />);

    expect(
      screen.getByText(/Live context pack unavailable — this review is showing fallback demo data/)
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Get JSON pack/ })).not.toBeInTheDocument();
  });

  it("fetches and displays the live JSON pack, preferring the ETag-derived hash over the body", async () => {
    mockedFetchContextPack.mockResolvedValue({
      format: "json",
      content: JSON.stringify({ packHash: "body-hash-should-be-ignored" }),
      contentType: "application/json; charset=utf-8",
      etag: '"sha256-abc123"'
    });

    render(<ContextPackAction request={request} analysisId="analysis-1" source="api" />);
    fireEvent.click(screen.getByRole("button", { name: /Get JSON pack/ }));

    expect(await screen.findByText("abc123")).toBeInTheDocument();
    expect(mockedFetchContextPack).toHaveBeenCalledWith(request, "json", "analysis-1");
    expect(screen.queryByText("body-hash-should-be-ignored")).not.toBeInTheDocument();
  });

  it("falls back to parsing the pack hash from the markdown body when no ETag is exposed", async () => {
    const markdown = "# PatchDocket Context Pack\n\n- Pack hash: `deadbeef`\n";
    mockedFetchContextPack.mockResolvedValue({
      format: "markdown",
      content: markdown,
      contentType: "text/markdown; charset=utf-8",
      etag: null
    });

    render(<ContextPackAction request={request} analysisId="analysis-1" source="api" />);
    fireEvent.click(screen.getByRole("button", { name: /Get Markdown pack/ }));

    expect(await screen.findByText("deadbeef")).toBeInTheDocument();
    expect(mockedFetchContextPack).toHaveBeenCalledWith(request, "markdown", "analysis-1");
  });

  it("surfaces an error instead of silently failing when the request rejects", async () => {
    mockedFetchContextPack.mockRejectedValue(new Error("Context pack request failed with HTTP 500."));

    render(<ContextPackAction request={request} analysisId="analysis-1" source="api" />);
    fireEvent.click(screen.getByRole("button", { name: /Get JSON pack/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/HTTP 500/);
  });

  it("copies the fetched pack content to the clipboard", async () => {
    mockedFetchContextPack.mockResolvedValue({
      format: "json",
      content: '{"packHash":"abc"}',
      contentType: "application/json",
      etag: null
    });

    render(<ContextPackAction request={request} analysisId="analysis-1" source="api" />);
    fireEvent.click(screen.getByRole("button", { name: /Get JSON pack/ }));
    const copyButton = await screen.findByRole("button", { name: /Copy/ });
    fireEvent.click(copyButton);

    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('{"packHash":"abc"}')
    );
  });
});
