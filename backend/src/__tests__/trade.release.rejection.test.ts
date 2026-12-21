/** Structured rejection reasons for full releases (issue #702). */

jest.mock("../services/contract.service", () => ({
  ContractService: jest.fn(),
  buildConfirmDeliveryTx: jest.fn(),
  buildReleaseFundsTx: jest.fn(),
}));

import type { Response } from "express";
import { TradeController } from "../controllers/trade.controller";
import { AuthRequest } from "../services/auth.service";
import { buildReleaseFundsTx } from "../services/contract.service";
import { TradeAccessDeniedError } from "../services/trade.service";

describe("TradeController.releaseFunds rejections", () => {
  const tradeService = { getTradeById: jest.fn() };
  const rejections = { record: jest.fn() };
  const controller = new TradeController(tradeService as never, {} as never, rejections);

  const trade = (overrides: Record<string, unknown> = {}) => ({
    tradeId: "4294967297",
    buyerAddress: "GBUYER",
    sellerAddress: "GSELLER",
    status: "DELIVERED",
    ...overrides,
  });

  async function release(walletAddress = "GBUYER") {
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    await controller.releaseFunds(
      { params: { id: "12" }, user: { walletAddress } } as unknown as AuthRequest,
      res as unknown as Response,
      next,
    );
    return { res, error: next.mock.calls[0]?.[0] };
  }

  beforeEach(() => {
    jest.resetAllMocks();
    rejections.record.mockResolvedValue(undefined);
  });

  it("records nothing when the release transaction is built", async () => {
    tradeService.getTradeById.mockResolvedValue(trade());
    (buildReleaseFundsTx as jest.Mock).mockResolvedValue("xdr");

    const { res } = await release();

    expect(res.json).toHaveBeenCalledWith({ unsignedXdr: "xdr" });
    expect(rejections.record).not.toHaveBeenCalled();
  });

  it("records the current status, under the canonical trade id", async () => {
    tradeService.getTradeById.mockResolvedValue(trade({ status: "FUNDED" }));

    const { error } = await release();

    expect(error.statusCode).toBe(400);
    expect(rejections.record).toHaveBeenCalledWith({
      tradeId: "4294967297",
      kind: "RELEASE",
      requestedBy: "GBUYER",
      reasonCode: "INVALID_TRADE_STATUS",
      message: "Trade must be DELIVERED to release funds (current: FUNDED)",
      details: { currentStatus: "FUNDED" },
    });
  });

  it("records the seller trying to release", async () => {
    tradeService.getTradeById.mockResolvedValue(trade());

    const { error } = await release("GSELLER");

    expect(error.statusCode).toBe(403);
    expect(rejections.record).toHaveBeenCalledWith(
      expect.objectContaining({ reasonCode: "CALLER_NOT_AUTHORIZED", requestedBy: "GSELLER" }),
    );
  });

  it("records a caller who is not a party to the trade", async () => {
    tradeService.getTradeById.mockRejectedValue(new TradeAccessDeniedError());

    const { error } = await release("GSTRANGER");

    expect(error.statusCode).toBe(403);
    expect(rejections.record).toHaveBeenCalledWith(
      expect.objectContaining({ reasonCode: "CALLER_NOT_AUTHORIZED", tradeId: "12" }),
    );
  });

  it("records a failed transaction build", async () => {
    tradeService.getTradeById.mockResolvedValue(trade());
    (buildReleaseFundsTx as jest.Mock).mockRejectedValue(new Error("rpc down"));

    const { error } = await release();

    expect(error.statusCode).toBe(500);
    expect(rejections.record).toHaveBeenCalledTimes(1);
    expect(rejections.record).toHaveBeenCalledWith(
      expect.objectContaining({ reasonCode: "TX_BUILD_FAILED", message: "rpc down" }),
    );
  });
});
