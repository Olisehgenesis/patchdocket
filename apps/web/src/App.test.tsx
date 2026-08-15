import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

beforeEach(() => {
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) }
  });
});

describe("PatchProof review", () => {
  it("shows ranked source-backed obligations from demo data", async () => {
    render(<App />);

    expect(await screen.findByRole("heading", { name: /Review what this patch owes/ })).toBeInTheDocument();
    expect(screen.getAllByText("POST /api/checkout")).not.toHaveLength(0);
    expect(screen.getByLabelText(/Evidence path:/)).toBeInTheDocument();
    expect(screen.getByText("50")).toBeInTheDocument();
  });

  it("exposes unsupported changes without inferring a claim", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: /Review what this patch owes/ });

    fireEvent.click(screen.getByRole("button", { name: /loadCouponPolicy/ }));

    expect(screen.getByText("No claim made")).toBeInTheDocument();
    expect(screen.getByText(/Runtime module selection cannot be resolved statically/)).toBeInTheDocument();
  });

  it("switches to owed tests and copies a targeted command", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: /Review what this patch owes/ });

    fireEvent.click(screen.getByRole("tab", { name: /Tests owed/ }));
    const copyButton = screen.getByRole("button", { name: /Copy command for checkout totals integration/ });
    fireEvent.click(copyButton);

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "pnpm vitest run test/checkout/totals.test.ts"
    ));
  });
});
