import { PrismaClient, TradeStatus } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/db";
import { getAdminAllowlistLowercase } from "../lib/accessControl";
import { evaluateEvidenceRetention, hasActiveDispute } from "../lib/evidenceRetention";
import { IPFSService } from "./ipfs.service";

export type DisputeEvidenceType = "video" | "manifest";

export class DisputeEvidenceTradeNotFoundError extends Error {
  status = 404;
  constructor() {
    super("Trade not found");
    this.name = "DisputeEvidenceTradeNotFoundError";
  }
}

export class DisputeEvidenceAccessDeniedError extends Error {
  status = 403;
  constructor() {
    super("Access denied: you are not allowed to view this dispute evidence");
    this.name = "DisputeEvidenceAccessDeniedError";
  }
}

export class TradeNotDisputedError extends Error {
  status = 409;
  constructor() {
    super("Evidence is available only for disputed trades");
    this.name = "TradeNotDisputedError";
  }
}

type EvidenceListDatabase = Pick<PrismaClient, "trade" | "dispute" | "tradeEvidence" | "deliveryManifest">;

type ListOptions = { type?: DisputeEvidenceType; page: number; limit: number };

type ViewContext = { isAdmin: boolean; disputeActive: boolean; participant: string };

export class TradeEvidenceListService {
  constructor(
    private readonly prisma: EvidenceListDatabase = defaultPrisma,
    private readonly ipfs = new IPFSService(),
  ) {}

  async list(tradeId: string, callerAddress: string, options: ListOptions) {
    const trade = await this.prisma.trade.findUnique({ where: { tradeId } });
    if (!trade) throw new DisputeEvidenceTradeNotFoundError();

    const caller = callerAddress.toLowerCase();
    const isAdmin = getAdminAllowlistLowercase().has(caller);
    if (trade.buyerAddress.toLowerCase() !== caller && trade.sellerAddress.toLowerCase() !== caller && !isAdmin) {
      throw new DisputeEvidenceAccessDeniedError();
    }

    const dispute = await this.prisma.dispute.findUnique({ where: { tradeId } });
    if (trade.status !== TradeStatus.DISPUTED && !dispute) throw new TradeNotDisputedError();

    const view: ViewContext = {
      isAdmin,
      disputeActive: hasActiveDispute(trade.status, dispute?.status),
      participant: callerAddress,
    };

    if (options.type === "manifest") {
      return this.listManifest(tradeId, options);
    }
    if (options.type === "video") {
      return this.listVideos(tradeId, options, view);
    }

    // A manifest is a single metadata record while videos can be numerous. For
    // the mixed view, merge in timestamp order before applying pagination.
    const [videos, manifest] = await Promise.all([
      this.prisma.tradeEvidence.findMany({ where: { tradeId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
      this.prisma.deliveryManifest.findUnique({ where: { tradeId } }),
    ]);
    const all = [
      ...videos.map((video) => this.videoItem(video, view)),
      ...(manifest ? [this.manifestItem(manifest)] : []),
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
    return this.paginate(all, options);
  }

  private async listVideos(tradeId: string, options: ListOptions, view: ViewContext) {
    const [records, total] = await Promise.all([
      this.prisma.tradeEvidence.findMany({
        where: { tradeId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (options.page - 1) * options.limit,
        take: options.limit,
      }),
      this.prisma.tradeEvidence.count({ where: { tradeId } }),
    ]);
    return this.paginationResponse(records.map((record) => this.videoItem(record, view)), total, options);
  }

  private async listManifest(tradeId: string, options: ListOptions) {
    const manifest = await this.prisma.deliveryManifest.findUnique({ where: { tradeId } });
    const items = manifest ? [this.manifestItem(manifest)] : [];
    return this.paginate(items, options);
  }

  private videoItem(
    record: { id: number; cid: string; filename: string; mimeType: string; uploadedBy: string; createdAt: Date },
    view: ViewContext,
  ) {
    if (evaluateEvidenceRetention(record.createdAt, view.disputeActive).expired) {
      return {
        id: `video:${record.id}`,
        type: "video" as const,
        cid: "redacted",
        filename: "redacted",
        mimeType: record.mimeType,
        uploadedBy: view.isAdmin ? record.uploadedBy : "redacted",
        downloadUrl: null,
        expiresAt: null,
        createdAt: record.createdAt,
        retentionExpired: true,
      };
    }

    const signed = this.ipfs.getSignedFileUrl(record.cid, undefined, view.participant);
    return {
      id: `video:${record.id}`,
      type: "video" as const,
      cid: record.cid,
      filename: record.filename,
      mimeType: record.mimeType,
      uploadedBy: record.uploadedBy,
      downloadUrl: signed.url,
      expiresAt: signed.expiresAt,
      createdAt: record.createdAt,
      retentionExpired: false,
    };
  }

  private manifestItem(manifest: { id: number; tradeId: string; createdAt: Date }) {
    // Delivery manifests are retained in the database (not IPFS) because they
    // may include sensitive transport data. They are represented in the list
    // but intentionally do not expose a downloadable public URL.
    return {
      id: `manifest:${manifest.id}`,
      type: "manifest" as const,
      tradeId: manifest.tradeId,
      filename: "delivery-manifest.json",
      mimeType: "application/json",
      downloadUrl: null,
      expiresAt: null,
      createdAt: manifest.createdAt,
    };
  }

  private paginate<T extends { createdAt: Date }>(items: T[], options: ListOptions) {
    const total = items.length;
    const start = (options.page - 1) * options.limit;
    return this.paginationResponse(items.slice(start, start + options.limit), total, options);
  }

  private paginationResponse<T>(items: T[], total: number, options: ListOptions) {
    return {
      items,
      pagination: {
        page: options.page,
        limit: options.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / options.limit)),
      },
    };
  }
}
