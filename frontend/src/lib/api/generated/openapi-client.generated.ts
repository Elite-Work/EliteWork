// GENERATED FILE - DO NOT EDIT.
//
// Source: backend/src/docs/openapi.json
// Regenerate: node scripts/codegen-api-clients.mjs

export const OPENAPI_SOURCE_PATH = "backend/src/docs/openapi.json" as const;
export const OPENAPI_SPEC_VERSION = "1.0.0" as const;
export const OPENAPI_SPEC_SHA256 = "bfc5c568b41705041dc19e954a679d049a722489c0e19122c5c5ca9422ca39a9" as const;

export type OpenApiHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

export interface OpenApiOperationMeta {
  readonly operationId: string;
  readonly method: OpenApiHttpMethod;
  readonly path: string;
  readonly pathParams: readonly string[];
  readonly queryParams: readonly string[];
  readonly requiresBearerAuth: boolean;
  readonly requiresAdminAuth: boolean;
  readonly requestSchema: string | null;
  readonly responseSchemas: Readonly<Record<string, string | null>>;
}

export interface OpenApiSchemas {
  AdminStreamListResponse: {
    items: Array<OpenApiSchemas["AdminStreamSummary"]>;
    pagination: {
      limit: number;
      page: number;
      total: number;
      totalPages: number;
    };
  };
  AdminStreamSummary: {
    adminTags: Array<string>;
    claimed: string;
    createdAt: string;
    pendingClawback: string;
    recipient: string;
    status: OpenApiSchemas["StreamStatus"];
    streamId: string;
    totalVested: string;
    unclaimed: string;
    updatedAt: string;
    vestingState: OpenApiSchemas["VestingState"];
  };
  AppErrorResponse: {
    code: "VALIDATION_ERROR" | "AUTH_ERROR" | "DOMAIN_ERROR" | "INFRA_ERROR" | "NOT_FOUND" | "INTERNAL_ERROR" | "CLAWBACK_TOO_LARGE" | "CLAWBACK_INVALID_AMOUNT" | "SUBMISSION_VALIDATION_ERROR" | "SUBMISSION_NETWORK_ERROR" | "SUBMISSION_CONTRACT_ERROR" | "SUBMISSION_AUTHORIZATION_ERROR";
    details: (Record<string, unknown>) | (Array<Record<string, unknown>>);
    message: string;
  };
  AuditEvent: {
    actor: string;
    eventType: string;
    metadata: Record<string, unknown>;
    timestamp: string;
  };
  AuditHistoryResponse: {
    canonicalPayload?: Record<string, unknown> | null;
    csv?: string;
    events?: Array<OpenApiSchemas["AuditEvent"]>;
    format: "json" | "csv";
    integrity?: OpenApiSchemas["SignedAuditIntegrity"];
  };
  AuditVerifyResponse: {
    algorithm: string;
    keyId: string | null;
    payloadHash: string;
    valid: boolean;
  };
  AuthChallengeRequest: {
    walletAddress: string;
  };
  AuthChallengeResponse: {
    challenge: string;
  };
  AuthVerifyRequest: {
    signedChallenge: string;
    walletAddress: string;
  };
  AuthVerifyResponse: {
    token: string;
  };
  DisputeCategory: {
    createdAt: string;
    description?: string | null;
    id: number;
    isActive: boolean;
    name: string;
    updatedAt: string;
  };
  DisputeCategoryListResponse: {
    items: Array<OpenApiSchemas["DisputeCategory"]>;
  };
  DisputeCategoryMutationRequest: {
    description?: string;
    isActive?: boolean;
    name: string;
  };
  DisputeCategoryUpdateRequest: {
    description?: string;
    isActive?: boolean;
    name?: string;
  };
  DisputeListResponse: {
    items: Array<OpenApiSchemas["DisputeResponse"]>;
    pagination: {
      limit: number;
      page: number;
      total: number;
      totalPages: number;
    };
  };
  DisputeResponse: {
    createdAt: string;
    id: number;
    initiator: string;
    reason: string;
    resolvedAt?: string | null;
    status: "OPEN" | "UNDER_REVIEW" | "RESOLVED" | "CLOSED";
    trade: {
      amountUsdc?: string;
      buyerAddress?: string;
      sellerAddress?: string;
    };
    tradeId: string;
    updatedAt: string;
  };
  DisputeTransitionRequest: {
    status: "UNDER_REVIEW" | "RESOLVED" | "CLOSED";
  };
  ErrorEnvelope: {
    error: string;
  };
  EvidenceListResponse: {
    evidence: Array<Record<string, unknown>>;
  };
  EvidenceUploadResponse: Record<string, unknown>;
  GoalsAnalyticsResponse: {
    activeGoals: number;
    completedGoals: number;
    goals: Array<{
      currentAmountUsdc: string;
      daysRemaining: number;
      deadline: string;
      goalId: string;
      isOnTrack: boolean;
      percentageComplete: number;
      status: string;
      targetAmountUsdc: string;
      vaultBalance: string;
    }>;
    overallProgressPercentage: number;
    timestamp: string;
    totalCurrentAmount: string;
    totalGoals: number;
    totalTargetAmount: string;
    walletAddress: string;
  };
  HealthIndicator: {
    message: string;
    responseTime: number;
    status: "up" | "down";
  };
  HealthResponse: {
    checks: {
      config: OpenApiSchemas["HealthIndicator"];
      database: OpenApiSchemas["HealthIndicator"];
      indexer: OpenApiSchemas["HealthIndicator"];
      ipfs: OpenApiSchemas["HealthIndicator"];
      redis: OpenApiSchemas["HealthIndicator"];
      stellar: OpenApiSchemas["HealthIndicator"];
    };
    details: {
      databaseLatency: number;
      indexerLagSeconds: number;
      ipfsGateway: string;
      lastProcessedLedger: number | null;
      missingEnvVars: Array<string>;
      redisLatency: number;
      stellarNetwork: string;
    };
    status: "healthy" | "degraded" | "unhealthy";
    timestamp: string;
    uptime: number;
  };
  InAppNotification: {
    createdAt: string;
    id: number;
    isRead: boolean;
    message: string;
    metadata: Record<string, unknown> | null;
    title: string;
    type: string;
  };
  LivenessResponse: {
    status: "alive";
    timestamp: string;
  };
  LogoutResponse: {
    message: string;
  };
  ManifestRequest: {
    driverIdNumber: string;
    driverName: string;
    expectedDeliveryAt: string;
    routeDescription: string;
    vehicleRegistration: string;
  };
  ManifestSubmissionResponse: {
    manifestId: (string) | (number);
    unsignedXdr: string;
  };
  ManifestView: {
    roleView?: string;
    tradeId: string;
    [key: string]: unknown;
  };
  MessageResponse: {
    message: string;
  };
  NotificationListResponse: {
    notifications: Array<OpenApiSchemas["InAppNotification"]>;
    pagination: {
      limit: number;
      page: number;
      total: number;
      totalPages: number;
    };
    unreadCount: number;
  };
  NotificationPreferences: Record<string, Array<"email" | "push" | "in-app" | "sms">>;
  NotificationPreferencesResponse: {
    phoneNumber: string | null;
    preferences: OpenApiSchemas["NotificationPreferences"];
  };
  NotificationPreferencesUpdateResponse: {
    preferences: OpenApiSchemas["NotificationPreferences"];
  };
  NotificationReadAllResponse: {
    count: number;
    message: string;
  };
  PathPaymentQuoteResponse: {
    routes: Array<OpenApiSchemas["PathPaymentRoute"]>;
  };
  PathPaymentRoute: Record<string, unknown>;
  PilotCooperativeRecord: {
    adminWallet: string;
    contactEmail: string;
    createdAt: string;
    description?: string;
    estimatedMembers?: number;
    id: string;
    isTrialPeriod: boolean;
    name: string;
    region: string;
    status: string;
    trialDays: number;
    trialEndsAt: string;
    trialPeriod: boolean;
    updatedAt: string;
  };
  PilotRegisterRequest: {
    adminWallet: string;
    contactEmail: string;
    description?: string;
    estimatedMembers?: number;
    name: string;
    region: string;
  };
  ReadinessResponse: {
    checks?: {
      database: OpenApiSchemas["HealthIndicator"];
      indexer: OpenApiSchemas["HealthIndicator"];
      redis: OpenApiSchemas["HealthIndicator"];
    };
    status: "ready" | "not_ready";
    timestamp: string;
  };
  ReputationEvent: {
    event: string;
    id: string;
    impact: number;
    impactLabel: string;
    timestamp: string;
    type: "trade_completed" | "trade_initiated" | "dispute_initiated" | "dispute_resolved" | "dispute_involved" | "account_created";
  };
  ReputationResponse: {
    completedTrades: number;
    disputedTrades: number;
    history: Array<OpenApiSchemas["ReputationEvent"]>;
    successRate: number;
    totalTrades: number;
    trustScore: number;
  };
  SignedAuditIntegrity: {
    algorithm?: string;
    keyId?: string | null;
    signature?: string;
    [key: string]: unknown;
  };
  SmsSettingsRequest: {
    phoneNumber: string;
  };
  StellarAsset: {
    authClawbackEnabled: boolean;
    authRequired: boolean;
    authRevocable: boolean;
    code: string;
    issuer: string;
    numAccounts: number;
    supply: string;
  };
  StellarError: {
    error: string;
  };
  StreamClawbackPreviewRequest: {
    amount: string;
  };
  StreamClawbackPreviewResponse: {
    postClawbackBalance: string;
    preview: boolean;
    remainingVested: string;
    requestedClawback: string;
    streamId: string;
    timestamp: string;
  };
  StreamLockRequest: {
    reason?: string;
  };
  StreamLockResponse: {
    locked: boolean;
    lockedAt: string;
    lockedBy: string;
    reason?: string | null;
    streamId: string;
  };
  StreamStatus: "ACTIVE" | "SUSPENDED" | "TERMINATED" | "COMPLETED";
  StreamTerminateRequest: {
    reason?: string;
    unsignedTxXdr?: string;
  };
  StreamTerminateResponse: {
    previousStatus: OpenApiSchemas["StreamStatus"];
    reason?: string | null;
    reversible: boolean;
    signedTxXdr?: string | null;
    status: OpenApiSchemas["StreamStatus"];
    streamId: string;
    terminatedAt: string;
    terminatedBy: string;
    unclaimed?: string;
  };
  StreamUnlockRequest: {
    reason?: string;
  };
  StreamUnlockResponse: {
    locked: boolean;
    reason?: string | null;
    streamId: string;
    unlockedAt: string;
    unlockedBy: string;
  };
  TradeListResponse: {
    items: Array<OpenApiSchemas["TradeSummary"]>;
    pageInfo?: {
      hasNextPage: boolean;
      limit: number;
      nextCursor: string | null;
    };
    pagination?: {
      limit: number;
      page: number;
      total: number;
      totalPages: number;
    };
    [key: string]: unknown;
  };
  TradeMutationRequest: {
    amountUsdc: (string) | (number);
    buyerLossBps: number;
    commodity?: string;
    sellerAddress: string;
    sellerLossBps: number;
  };
  TradeMutationResponse: {
    tradeId: string;
    unsignedXdr: string;
  };
  TradeStatsResponse: Record<string, unknown>;
  TradeSummary: {
    amountUsdc?: string;
    buyerAddress?: string;
    sellerAddress?: string;
    status?: string;
    tradeId: string;
    [key: string]: unknown;
  };
  UnsignedXdrResponse: {
    unsignedXdr: string;
  };
  UpdateProfileRequest: {
    avatarUrl?: string;
    displayName?: string;
  };
  UserProfile: {
    address: string;
    avatar_url?: string | null;
    created_at?: string | null;
    display_name?: string | null;
    updated_at?: string | null;
    [key: string]: unknown;
  };
  VestingState: "not_started" | "vesting" | "fully_vested";
  WalletBalanceResponse: {
    asset: string;
    balance: string;
  };
}

export type OpenApiSchemaName = keyof OpenApiSchemas;

export const OPENAPI_OPERATIONS = {
  "delete.api.admin.contract.mediators.address": {
    operationId: "delete.api.admin.contract.mediators.address",
    method: "DELETE",
    path: "/api/admin/contract/mediators/{address}",
    pathParams: ["address"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":"UnsignedXdrResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","500":null},
  },
  "delete.dispute_categories.id": {
    operationId: "delete.dispute_categories.id",
    method: "DELETE",
    path: "/dispute-categories/{id}",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"204":null,"400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "get.api.admin.audit": {
    operationId: "get.api.admin.audit",
    method: "GET",
    path: "/api/admin/audit",
    pathParams: [],
    queryParams: ["cursor","limit","page"],
    requiresBearerAuth: false,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":null,"401":"ErrorEnvelope"},
  },
  "get.api.admin.auth.claims": {
    operationId: "get.api.admin.auth.claims",
    method: "GET",
    path: "/api/admin/auth/claims",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":null,"401":"ErrorEnvelope","403":"ErrorEnvelope"},
  },
  "get.api.admin.features": {
    operationId: "get.api.admin.features",
    method: "GET",
    path: "/api/admin/features",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":null,"401":"ErrorEnvelope"},
  },
  "get.api.admin.streams": {
    operationId: "get.api.admin.streams",
    method: "GET",
    path: "/api/admin/streams",
    pathParams: [],
    queryParams: ["adminTag","limit","page","status","vestingState"],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":"AdminStreamListResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","500":null},
  },
  "get.api.admin.streams.id": {
    operationId: "get.api.admin.streams.id",
    method: "GET",
    path: "/api/admin/streams/{id}",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":null,"400":"AppErrorResponse","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "get.dispute_categories": {
    operationId: "get.dispute_categories",
    method: "GET",
    path: "/dispute-categories",
    pathParams: [],
    queryParams: ["includeInactive"],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"DisputeCategoryListResponse","400":null,"401":"ErrorEnvelope","500":null},
  },
  "get.dispute_categories.id": {
    operationId: "get.dispute_categories.id",
    method: "GET",
    path: "/dispute-categories/{id}",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"DisputeCategory","400":null,"401":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "get.disputes": {
    operationId: "get.disputes",
    method: "GET",
    path: "/disputes",
    pathParams: [],
    queryParams: ["limit","page","status"],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"DisputeListResponse","401":"ErrorEnvelope","403":"ErrorEnvelope","500":null},
  },
  "get.evidence.cid.stream": {
    operationId: "get.evidence.cid.stream",
    method: "GET",
    path: "/evidence/{cid}/stream",
    pathParams: ["cid"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":null,"206":null,"400":"AppErrorResponse","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","410":"ErrorEnvelope","502":"ErrorEnvelope"},
  },
  "get.goals": {
    operationId: "get.goals",
    method: "GET",
    path: "/goals",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"GoalsAnalyticsResponse","401":"ErrorEnvelope","500":null},
  },
  "get.health": {
    operationId: "get.health",
    method: "GET",
    path: "/health",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"HealthResponse","503":null},
  },
  "get.health.live": {
    operationId: "get.health.live",
    method: "GET",
    path: "/health/live",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"LivenessResponse"},
  },
  "get.health.ready": {
    operationId: "get.health.ready",
    method: "GET",
    path: "/health/ready",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"ReadinessResponse","503":null},
  },
  "get.health.startup": {
    operationId: "get.health.startup",
    method: "GET",
    path: "/health/startup",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"ReadinessResponse","503":null},
  },
  "get.notifications": {
    operationId: "get.notifications",
    method: "GET",
    path: "/notifications",
    pathParams: [],
    queryParams: ["limit","page","unreadOnly"],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"NotificationListResponse","400":null,"401":"ErrorEnvelope","500":null},
  },
  "get.notifications.preferences": {
    operationId: "get.notifications.preferences",
    method: "GET",
    path: "/notifications/preferences",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"NotificationPreferencesResponse","401":"ErrorEnvelope","500":null},
  },
  "get.stellar.account.address.balance": {
    operationId: "get.stellar.account.address.balance",
    method: "GET",
    path: "/stellar/account/{address}/balance",
    pathParams: ["address"],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":null,"400":"StellarError","502":"StellarError"},
  },
  "get.stellar.assets": {
    operationId: "get.stellar.assets",
    method: "GET",
    path: "/stellar/assets",
    pathParams: [],
    queryParams: ["issuer"],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":null,"502":"StellarError"},
  },
  "get.stellar.assets.code": {
    operationId: "get.stellar.assets.code",
    method: "GET",
    path: "/stellar/assets/{code}",
    pathParams: ["code"],
    queryParams: ["issuer"],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":null,"404":"StellarError","502":"StellarError"},
  },
  "get.stellar.fees": {
    operationId: "get.stellar.fees",
    method: "GET",
    path: "/stellar/fees",
    pathParams: [],
    queryParams: ["operations"],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":null,"502":"StellarError"},
  },
  "get.stellar.tx.hash.status": {
    operationId: "get.stellar.tx.hash.status",
    method: "GET",
    path: "/stellar/tx/{hash}/status",
    pathParams: ["hash"],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":null,"400":"StellarError","404":null,"502":"StellarError"},
  },
  "get.trades": {
    operationId: "get.trades",
    method: "GET",
    path: "/trades",
    pathParams: [],
    queryParams: ["cursor","limit","page","q","sort","status"],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"TradeListResponse","400":"AppErrorResponse","401":"ErrorEnvelope"},
  },
  "get.trades.export": {
    operationId: "get.trades.export",
    method: "GET",
    path: "/trades/export",
    pathParams: [],
    queryParams: ["dateFrom","dateTo","format","limit","page","status","tradeId"],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":null,"400":null,"401":"ErrorEnvelope","404":"ErrorEnvelope","429":null,"500":null},
  },
  "get.trades.id": {
    operationId: "get.trades.id",
    method: "GET",
    path: "/trades/{id}",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"TradeSummary","400":"AppErrorResponse","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope"},
  },
  "get.trades.id.evidence": {
    operationId: "get.trades.id.evidence",
    method: "GET",
    path: "/trades/{id}/evidence",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"EvidenceListResponse","400":"AppErrorResponse","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope"},
  },
  "get.trades.id.history": {
    operationId: "get.trades.id.history",
    method: "GET",
    path: "/trades/{id}/history",
    pathParams: ["id"],
    queryParams: ["format","signed"],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"AuditHistoryResponse","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "get.trades.id.history.verify": {
    operationId: "get.trades.id.history.verify",
    method: "GET",
    path: "/trades/{id}/history/verify",
    pathParams: ["id"],
    queryParams: ["signature"],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"AuditVerifyResponse","400":"ErrorEnvelope","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "get.trades.id.manifest": {
    operationId: "get.trades.id.manifest",
    method: "GET",
    path: "/trades/{id}/manifest",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"ManifestView","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "get.trades.id.receipt": {
    operationId: "get.trades.id.receipt",
    method: "GET",
    path: "/trades/{id}/receipt",
    pathParams: ["id"],
    queryParams: ["format"],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":null,"400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "get.trades.stats": {
    operationId: "get.trades.stats",
    method: "GET",
    path: "/trades/stats",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"TradeStatsResponse","401":"ErrorEnvelope"},
  },
  "get.treasury.balance": {
    operationId: "get.treasury.balance",
    method: "GET",
    path: "/treasury/balance",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":null,"401":"ErrorEnvelope","500":null},
  },
  "get.treasury.config": {
    operationId: "get.treasury.config",
    method: "GET",
    path: "/treasury/config",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":null,"401":"ErrorEnvelope","500":null},
  },
  "get.users.address": {
    operationId: "get.users.address",
    method: "GET",
    path: "/users/{address}",
    pathParams: ["address"],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"UserProfile","404":"ErrorEnvelope","500":null},
  },
  "get.users.address.reputation": {
    operationId: "get.users.address.reputation",
    method: "GET",
    path: "/users/{address}/reputation",
    pathParams: ["address"],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"ReputationResponse","400":null,"500":null},
  },
  "get.users.me": {
    operationId: "get.users.me",
    method: "GET",
    path: "/users/me",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"UserProfile","401":"ErrorEnvelope","500":null},
  },
  "get.users.me.reputation": {
    operationId: "get.users.me.reputation",
    method: "GET",
    path: "/users/me/reputation",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"ReputationResponse","401":"ErrorEnvelope","500":null},
  },
  "get.wallet.balance": {
    operationId: "get.wallet.balance",
    method: "GET",
    path: "/wallet/balance",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"WalletBalanceResponse","400":"ErrorEnvelope","401":"ErrorEnvelope","500":null},
  },
  "get.wallet.path_payment_quote": {
    operationId: "get.wallet.path_payment_quote",
    method: "GET",
    path: "/wallet/path-payment-quote",
    pathParams: [],
    queryParams: ["sourceAmount","sourceAsset","sourceAssetIssuer"],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"PathPaymentQuoteResponse","400":"ErrorEnvelope","401":"ErrorEnvelope","500":null},
  },
  "patch.api.admin.contract.fee": {
    operationId: "patch.api.admin.contract.fee",
    method: "PATCH",
    path: "/api/admin/contract/fee",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":"UnsignedXdrResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","500":null},
  },
  "patch.dispute_categories.id": {
    operationId: "patch.dispute_categories.id",
    method: "PATCH",
    path: "/dispute-categories/{id}",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: "DisputeCategoryUpdateRequest",
    responseSchemas: {"200":"DisputeCategory","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","409":"ErrorEnvelope","500":null},
  },
  "patch.notifications.id.read": {
    operationId: "patch.notifications.id.read",
    method: "PATCH",
    path: "/notifications/{id}/read",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"MessageResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "post.api.admin.contract.mediators": {
    operationId: "post.api.admin.contract.mediators",
    method: "POST",
    path: "/api/admin/contract/mediators",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":"UnsignedXdrResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","500":null},
  },
  "post.api.admin.sessions.revoke": {
    operationId: "post.api.admin.sessions.revoke",
    method: "POST",
    path: "/api/admin/sessions/revoke",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":null,"401":"ErrorEnvelope","403":"ErrorEnvelope"},
  },
  "post.api.admin.streams.id.clawback.preview": {
    operationId: "post.api.admin.streams.id.clawback.preview",
    method: "POST",
    path: "/api/admin/streams/{id}/clawback/preview",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: "StreamClawbackPreviewRequest",
    responseSchemas: {"200":"StreamClawbackPreviewResponse","400":"AppErrorResponse","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","409":"AppErrorResponse","500":null},
  },
  "post.api.admin.streams.id.lock": {
    operationId: "post.api.admin.streams.id.lock",
    method: "POST",
    path: "/api/admin/streams/{id}/lock",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: "StreamLockRequest",
    responseSchemas: {"200":"StreamLockResponse","400":"AppErrorResponse","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "post.api.admin.streams.id.reconcile": {
    operationId: "post.api.admin.streams.id.reconcile",
    method: "POST",
    path: "/api/admin/streams/{id}/reconcile",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":"StreamReconciliationResponse","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "post.api.admin.streams.id.resume": {
    operationId: "post.api.admin.streams.id.resume",
    method: "POST",
    path: "/api/admin/streams/{id}/resume",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":null,"400":"AppErrorResponse","401":"ErrorEnvelope","403":"AppErrorResponse","500":null},
  },
  "post.api.admin.streams.id.suspend": {
    operationId: "post.api.admin.streams.id.suspend",
    method: "POST",
    path: "/api/admin/streams/{id}/suspend",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: null,
    responseSchemas: {"200":null,"400":"AppErrorResponse","401":"ErrorEnvelope","403":"AppErrorResponse","500":null},
  },
  "post.api.admin.streams.id.terminate": {
    operationId: "post.api.admin.streams.id.terminate",
    method: "POST",
    path: "/api/admin/streams/{id}/terminate",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: "StreamTerminateRequest",
    responseSchemas: {"200":"StreamTerminateResponse","400":"AppErrorResponse","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","409":"AppErrorResponse","500":null},
  },
  "post.api.admin.streams.id.unlock": {
    operationId: "post.api.admin.streams.id.unlock",
    method: "POST",
    path: "/api/admin/streams/{id}/unlock",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: true,
    requestSchema: "StreamUnlockRequest",
    responseSchemas: {"200":"StreamUnlockResponse","400":"AppErrorResponse","401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "post.api.cooperatives.pilot_register": {
    operationId: "post.api.cooperatives.pilot_register",
    method: "POST",
    path: "/api/cooperatives/pilot-register",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: "PilotRegisterRequest",
    responseSchemas: {"201":"PilotCooperativeRecord","400":null,"429":"AppErrorResponse","500":null},
  },
  "post.auth.challenge": {
    operationId: "post.auth.challenge",
    method: "POST",
    path: "/auth/challenge",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: "AuthChallengeRequest",
    responseSchemas: {"200":"AuthChallengeResponse","400":null,"429":null},
  },
  "post.auth.logout": {
    operationId: "post.auth.logout",
    method: "POST",
    path: "/auth/logout",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"LogoutResponse","401":"ErrorEnvelope","500":null},
  },
  "post.auth.verify": {
    operationId: "post.auth.verify",
    method: "POST",
    path: "/auth/verify",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: "AuthVerifyRequest",
    responseSchemas: {"200":"AuthVerifyResponse","400":null,"401":"ErrorEnvelope","429":null},
  },
  "post.dispute_categories": {
    operationId: "post.dispute_categories",
    method: "POST",
    path: "/dispute-categories",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: "DisputeCategoryMutationRequest",
    responseSchemas: {"201":"DisputeCategory","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","409":"ErrorEnvelope","500":null},
  },
  "post.disputes.id.transition": {
    operationId: "post.disputes.id.transition",
    method: "POST",
    path: "/disputes/{id}/transition",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: "DisputeTransitionRequest",
    responseSchemas: {"200":"DisputeResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","409":"AppErrorResponse","500":null},
  },
  "post.evidence.video": {
    operationId: "post.evidence.video",
    method: "POST",
    path: "/evidence/video",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"201":"EvidenceUploadResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","413":"ErrorEnvelope","415":"ErrorEnvelope"},
  },
  "post.notifications.read_all": {
    operationId: "post.notifications.read_all",
    method: "POST",
    path: "/notifications/read-all",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"NotificationReadAllResponse","401":"ErrorEnvelope","500":null},
  },
  "post.stellar.account.create": {
    operationId: "post.stellar.account.create",
    method: "POST",
    path: "/stellar/account/create",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: false,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"201":null,"500":null},
  },
  "post.trades": {
    operationId: "post.trades",
    method: "POST",
    path: "/trades",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: "TradeMutationRequest",
    responseSchemas: {"201":"TradeMutationResponse","400":null,"401":"ErrorEnvelope","500":null},
  },
  "post.trades.id.confirm": {
    operationId: "post.trades.id.confirm",
    method: "POST",
    path: "/trades/{id}/confirm",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"UnsignedXdrResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "post.trades.id.deposit": {
    operationId: "post.trades.id.deposit",
    method: "POST",
    path: "/trades/{id}/deposit",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"UnsignedXdrResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "post.trades.id.dispute": {
    operationId: "post.trades.id.dispute",
    method: "POST",
    path: "/trades/{id}/dispute",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"UnsignedXdrResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "post.trades.id.manifest": {
    operationId: "post.trades.id.manifest",
    method: "POST",
    path: "/trades/{id}/manifest",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: "ManifestRequest",
    responseSchemas: {"201":"ManifestSubmissionResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","409":"ErrorEnvelope","500":null},
  },
  "post.trades.id.release": {
    operationId: "post.trades.id.release",
    method: "POST",
    path: "/trades/{id}/release",
    pathParams: ["id"],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":"UnsignedXdrResponse","400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","404":"ErrorEnvelope","500":null},
  },
  "post.treasury.withdraw": {
    operationId: "post.treasury.withdraw",
    method: "POST",
    path: "/treasury/withdraw",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: null,
    responseSchemas: {"200":null,"400":null,"401":"ErrorEnvelope","403":"ErrorEnvelope","500":null},
  },
  "put.notifications.preferences": {
    operationId: "put.notifications.preferences",
    method: "PUT",
    path: "/notifications/preferences",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: "NotificationPreferences",
    responseSchemas: {"200":"NotificationPreferencesUpdateResponse","400":null,"401":"ErrorEnvelope","500":null},
  },
  "put.notifications.sms_settings": {
    operationId: "put.notifications.sms_settings",
    method: "PUT",
    path: "/notifications/sms-settings",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: "SmsSettingsRequest",
    responseSchemas: {"200":"NotificationPreferencesResponse","400":null,"401":"ErrorEnvelope","500":null},
  },
  "put.users.me": {
    operationId: "put.users.me",
    method: "PUT",
    path: "/users/me",
    pathParams: [],
    queryParams: [],
    requiresBearerAuth: true,
    requiresAdminAuth: false,
    requestSchema: "UpdateProfileRequest",
    responseSchemas: {"200":"UserProfile","400":null,"401":"ErrorEnvelope","500":null},
  },
} as const satisfies Readonly<Record<string, OpenApiOperationMeta>>;

export type OpenApiOperationId = keyof typeof OPENAPI_OPERATIONS;

/**
 * Resolves a typed OpenAPI operation path template with URI-encoded path params.
 */
export function buildOpenApiPath(
  operationId: OpenApiOperationId,
  params?: Readonly<Record<string, string | number>>
): string {
  const meta = OPENAPI_OPERATIONS[operationId];
  return meta.path.replace(/\{([^}]+)\}/g, (segment: string) => {
    const paramName = segment.slice(1, -1);
    const raw = params?.[paramName];
    if (raw === undefined || raw === null || String(raw).length === 0) {
      throw new Error(`Missing required path parameter "${paramName}" for OpenAPI operation "${operationId}"`);
    }
    return encodeURIComponent(String(raw));
  });
}
