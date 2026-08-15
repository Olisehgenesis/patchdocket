import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { EvidencePath } from "@patchproof/shared";
import { EvidenceStrip, relationLabel } from "./EvidenceStrip";

const samplePath: EvidencePath = {
  nodes: [
    { id: "test:checkout", kind: "test", label: "checkout totals integration" },
    { id: "entrypoint:checkout", kind: "entrypoint", label: "POST /api/checkout" },
    { id: "symbol:calculateTotal", kind: "symbol", label: "calculateTotal" }
  ],
  edges: [
    { id: "e1", kind: "COVERS", from: "test:checkout", to: "entrypoint:checkout", confidence: 0.98 },
    { id: "e2", kind: "CALLS", from: "entrypoint:checkout", to: "symbol:calculateTotal", confidence: 0.99 }
  ],
  score: 0.97,
  reason: "Direct coverage of the affected checkout route."
};

describe("relationLabel", () => {
  it("humanizes edge kinds", () => {
    expect(relationLabel("READS_CONFIG")).toBe("reads config");
    expect(relationLabel("CALLS")).toBe("calls");
  });
});

describe("EvidenceStrip", () => {
  it("renders nodes left-to-right from the affected/test source to the changed symbol", () => {
    render(<EvidenceStrip path={samplePath} />);

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(within(items[0]).getByText("checkout totals integration")).toBeInTheDocument();
    expect(within(items[1]).getByText("POST /api/checkout")).toBeInTheDocument();
    expect(within(items[2]).getByText("calculateTotal")).toBeInTheDocument();
  });

  it("labels only the last node — the actual changed symbol — as changed", () => {
    render(<EvidenceStrip path={samplePath} />);

    const items = screen.getAllByRole("listitem");
    expect(within(items[0]).queryByText("changed")).not.toBeInTheDocument();
    expect(within(items[1]).queryByText("changed")).not.toBeInTheDocument();
    expect(within(items[2]).getByText("changed")).toBeInTheDocument();
  });

  it("associates each relation label with the correct connecting step", () => {
    render(<EvidenceStrip path={samplePath} />);

    // edges[0] (COVERS) connects node 0 -> node 1; edges[1] (CALLS) connects node 1 -> node 2.
    const items = screen.getAllByRole("listitem");
    expect(within(items[0]).getByText("covers")).toBeInTheDocument();
    expect(within(items[1]).getByText("calls")).toBeInTheDocument();
  });

  it("describes direction truthfully in the accessible name", () => {
    render(<EvidenceStrip path={samplePath} />);

    expect(
      screen.getByLabelText(/Evidence path: .*from checkout totals integration to changed symbol calculateTotal/)
    ).toBeInTheDocument();
  });
});
