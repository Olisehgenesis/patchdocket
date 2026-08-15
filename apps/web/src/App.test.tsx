import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

beforeEach(() => {
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) }
  });
});

describe("PatchDocket review", () => {
  it("explains how to read the dashboard before the review workspace", async () => {
    render(<App />);

    expect(await screen.findByText("How to read this patch review")).toBeInTheDocument();
    expect(screen.getByText("Inspect the patch")).toBeInTheDocument();
    expect(screen.getByText("Follow what it can affect")).toBeInTheDocument();
    expect(screen.getByText("Take the review with you")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /How to read this patch review/ }));
    expect(screen.queryByText("Inspect the patch")).not.toBeInTheDocument();
  });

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

  it("renders evidence paths from the affected/test source to the changed symbol, not the reverse", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: /Review what this patch owes/ });

    // The first obligation card (POST /api/checkout) is expanded by default.
    const evidence = screen.getByLabelText(/Evidence path: .*from POST \/api\/checkout to changed symbol calculateTotal/);
    const items = within(evidence).getAllByRole("listitem");
    expect(within(items[0]).getByText("POST /api/checkout")).toBeInTheDocument();
    expect(within(items[items.length - 1]).getByText("calculateTotal")).toBeInTheDocument();
    expect(within(items[items.length - 1]).getByText("changed")).toBeInTheDocument();
    expect(within(items[0]).queryByText("changed")).not.toBeInTheDocument();
  });

  it("disables live context pack export and explains why when showing fallback demo data", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: /Review what this patch owes/ });

    expect(screen.getByRole("region", { name: /Live context pack export/ })).toBeInTheDocument();
    expect(screen.getByText(/Live context pack unavailable/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Get JSON pack/ })).not.toBeInTheDocument();
  });
});
