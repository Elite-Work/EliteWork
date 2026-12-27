import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ActionBar } from "../ActionBar";
import type { TradeDetail, TradeStatus } from "@/types/trade";

const baseTrade: TradeDetail = {
  id: "TRD-12345",
  commodity: "Soybeans",
  quantity: "20 Tons",
  category: "Grains",
  status: "IN TRANSIT",
  initiatedAt: "Apr 20, 2026",
  buyer: {
    name: "Acme Buyer",
    walletAddress: "GBCBUYER000000000000000000000000000000000000000000000001",
    trustScore: 88,
  },
  seller: {
    name: "Delta Seller",
    walletAddress: "GBCSELLER00000000000000000000000000000000000000000000001",
    trustScore: 94,
  },
  vaultAmountLocked: 25000,
  assetValue: 24000,
  platformFeePercent: 2,
  platformFee: 480,
  networkGasEst: "0.013",
  contractId: "AMN-CTR-11",
  incoterms: "FOB",
  originPort: "Lagos",
  destinationPort: "Tema",
  eta: "May 1, 2026",
  etaLabel: "7 days",
  carrier: "Swift Logistics",
  timeline: [],
};

function renderActionBar(
  status: TradeStatus,
  confirmingDelivery = false,
  onConfirmDelivery = jest.fn(),
) {
  return render(
    <ActionBar
      trade={{ ...baseTrade, status }}
      onConfirmDelivery={onConfirmDelivery}
      confirmingDelivery={confirmingDelivery}
    />,
  );
}

describe("ActionBar", () => {
  it("renders the dispute, PoD verification and confirm delivery actions in transit", () => {
    renderActionBar("IN TRANSIT");

    expect(screen.getByText("Raise Dispute")).toBeInTheDocument();
    expect(screen.getByText("PoD Verification")).toBeInTheDocument();
    expect(screen.getByText("Confirm Delivery")).toBeInTheDocument();
    expect(screen.queryByText("Release Funds")).not.toBeInTheDocument();
  });

  it("shows only the dispute action while the trade is pending", () => {
    renderActionBar("PENDING");

    expect(screen.getByText("Raise Dispute")).toBeInTheDocument();
    expect(screen.queryByText("PoD Verification")).not.toBeInTheDocument();
    expect(screen.queryByText("Confirm Delivery")).not.toBeInTheDocument();
    expect(screen.queryByText("Release Funds")).not.toBeInTheDocument();
  });

  it("shows only the release funds action once the trade is settled", () => {
    renderActionBar("SETTLED");

    expect(screen.getByText("Release Funds")).toBeInTheDocument();
    expect(screen.queryByText("Raise Dispute")).not.toBeInTheDocument();
    expect(screen.queryByText("Confirm Delivery")).not.toBeInTheDocument();
  });

  it.each(["DRAFT", "DISPUTED"] as const)(
    "renders no actions while the trade is %s",
    (status) => {
      renderActionBar(status);

      expect(screen.queryByText("Raise Dispute")).not.toBeInTheDocument();
      expect(screen.queryByText("PoD Verification")).not.toBeInTheDocument();
      expect(screen.queryByText("Confirm Delivery")).not.toBeInTheDocument();
      expect(screen.queryByText("Release Funds")).not.toBeInTheDocument();
    },
  );

  it("invokes onConfirmDelivery when confirm delivery is clicked", async () => {
    const user = userEvent.setup();
    const onConfirmDelivery = jest.fn();
    renderActionBar("IN TRANSIT", false, onConfirmDelivery);

    await user.click(screen.getByText("Confirm Delivery"));

    expect(onConfirmDelivery).toHaveBeenCalledTimes(1);
  });

  it("disables confirm delivery and shows the pending label while confirming", async () => {
    const user = userEvent.setup();
    const onConfirmDelivery = jest.fn();
    renderActionBar("IN TRANSIT", true, onConfirmDelivery);

    const confirmButton = screen.getByText("Confirming…").closest("button");
    expect(confirmButton).toBeDisabled();

    await user.click(screen.getByText("Confirming…"));
    expect(onConfirmDelivery).not.toHaveBeenCalled();

    expect(screen.queryByText("Confirm Delivery")).not.toBeInTheDocument();
  });

  it("keeps confirm delivery enabled when not confirming", () => {
    renderActionBar("IN TRANSIT");

    expect(
      screen.getByText("Confirm Delivery").closest("button"),
    ).toBeEnabled();
  });
});
