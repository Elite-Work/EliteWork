import { act } from '@testing-library/react-native';

import { useTradeStore } from './tradeStore';
import { tradeApi } from '../api/trade';
import { offlineService } from '../services/offline.service';
import { AdminApiError } from '../api/errors';
import { NETWORK_ERROR_CODE } from '../api/errorInterceptor';
import type { Trade } from '../types/trade';

jest.mock('../services/offline.service', () => ({
  offlineService: {
    cacheTradeDetail: jest.fn(),
    getCachedTradeDetail: jest.fn(),
  },
}));

jest.mock('../api/trade', () => ({
  tradeApi: {
    listTrades: jest.fn(),
    getTrade: jest.fn(),
    createTrade: jest.fn(),
    confirmDelivery: jest.fn(),
    releaseFunds: jest.fn(),
    deposit: jest.fn(),
    initiateDispute: jest.fn(),
  },
}));

const mockList = tradeApi.listTrades as jest.MockedFunction<
  typeof tradeApi.listTrades
>;
const mockConfirm = tradeApi.confirmDelivery as jest.MockedFunction<
  typeof tradeApi.confirmDelivery
>;
const mockGet = tradeApi.getTrade as jest.MockedFunction<
  typeof tradeApi.getTrade
>;
const mockRelease = tradeApi.releaseFunds as jest.MockedFunction<
  typeof tradeApi.releaseFunds
>;
const mockDeposit = tradeApi.deposit as jest.MockedFunction<
  typeof tradeApi.deposit
>;
const mockCacheTradeDetail = offlineService.cacheTradeDetail as jest.MockedFunction<
  typeof offlineService.cacheTradeDetail
>;
const mockGetCachedTradeDetail =
  offlineService.getCachedTradeDetail as jest.MockedFunction<
    typeof offlineService.getCachedTradeDetail
  >;

function makeTrade(overrides: Partial<Trade> = {}): Trade {
  return {
    id: 1,
    tradeId: 'trade-1',
    buyerAddress: 'gbuyer',
    sellerAddress: 'gseller',
    amountUsdc: '100',
    status: 'FUNDED',
    ...overrides,
  };
}

function resetStore(): void {
  act(() => {
    useTradeStore.setState({
      isLoading: false,
      trades: [],
      total: 0,
      currentTrade: null,
      currentTradeIsCached: false,
      errorView: null,
      lastActionErrorView: null,
    });
  });
}

describe('useTradeStore — error slot routing', () => {
  beforeEach(() => {
    resetStore();
    jest.clearAllMocks();
    mockCacheTradeDetail.mockResolvedValue(undefined);
    mockGetCachedTradeDetail.mockResolvedValue(null);
  });

  it('writes fetchTrades failures to errorView (load slot)', async () => {
    mockList.mockRejectedValueOnce(
      new AdminApiError({
        code: NETWORK_ERROR_CODE,
        message: 'offline',
      }),
    );

    await act(async () => {
      await useTradeStore.getState().fetchTrades();
    });

    const state = useTradeStore.getState();
    // Assert on action/code, not message — the friendly copy is owned
    // by `mapAdminErrorCode` and may change without breaking tests.
    expect(state.errorView?.action).toBe('retry');
    expect(state.errorView?.code).toBe(NETWORK_ERROR_CODE);
    expect(state.lastActionErrorView).toBeNull();
  });

  it('writes confirmDelivery failures to lastActionErrorView (mutation slot)', async () => {
    mockConfirm.mockRejectedValueOnce(
      new AdminApiError({
        code: 'TRADE_INVALID_STATUS',
        message: 'cannot confirm',
        status: 400,
      }),
    );

    await act(async () => {
      await useTradeStore.getState().confirmDelivery('trade-1');
    });

    const state = useTradeStore.getState();
    expect(state.lastActionErrorView?.action).toBe('refresh');
    expect(state.lastActionErrorView?.code).toBe('TRADE_INVALID_STATUS');
    expect(state.errorView).toBeNull();
  });

  it('does NOT wipe lastActionErrorView when a follow-up fetch succeeds', async () => {
    // 1. confirmDelivery fails with TRADE_INVALID_STATUS → goes to mutation slot.
    mockConfirm.mockRejectedValueOnce(
      new AdminApiError({
        code: 'TRADE_INVALID_STATUS',
        message: 'cannot confirm',
      }),
    );
    await act(async () => {
      await useTradeStore.getState().confirmDelivery('trade-1');
    });
    expect(useTradeStore.getState().lastActionErrorView).not.toBeNull();

    // 2. Subsequent successful fetch should NOT erase the mutation banner.
    mockList.mockResolvedValueOnce({
      trades: [],
      total: 0,
      page: 1,
      limit: 20,
    });
    await act(async () => {
      await useTradeStore.getState().fetchTrades();
    });

    expect(useTradeStore.getState().lastActionErrorView).not.toBeNull();
    expect(useTradeStore.getState().errorView).toBeNull();
  });

  it('clears both slots at the start of every action', async () => {
    // Seed stale state in both slots.
    act(() => {
      useTradeStore.setState({
        errorView: {
          title: 'stale',
          message: 'stale',
          action: 'retry',
          code: 'STALE_LOAD',
        },
        lastActionErrorView: {
          title: 'stale',
          message: 'stale',
          action: 'retry',
          code: 'STALE_ACTION',
        },
      });
    });

    mockList.mockResolvedValueOnce({
      trades: [],
      total: 0,
      page: 1,
      limit: 20,
    });
    await act(async () => {
      await useTradeStore.getState().fetchTrades();
    });

    const state = useTradeStore.getState();
    expect(state.errorView).toBeNull();
    // Mutation slot lives across loads — only a mutation clears it.
    expect(state.lastActionErrorView?.code).toBe('STALE_ACTION');
  });

  it('clearErrorView() drops both error slots', () => {
    act(() => {
      useTradeStore.setState({
        errorView: {
          title: 'a',
          message: 'a',
          action: 'retry',
          code: 'A',
        },
        lastActionErrorView: {
          title: 'b',
          message: 'b',
          action: 'refresh',
          code: 'B',
        },
      });
    });

    act(() => {
      useTradeStore.getState().clearErrorView();
    });
    expect(useTradeStore.getState().errorView).toBeNull();
    expect(useTradeStore.getState().lastActionErrorView).toBeNull();
  });

  // Locks the silent-refresh invariant added alongside fetchTrade's
  // `{ silent?: boolean }` option. Both releaseFunds and deposit chain
  // into `fetchTrade(tradeId, { silent: true })` after their mutation
  // succeeds. If the chained refresh fails, the user must NOT see a
  // misleading "load failed" banner above a successful action — the
  // failure should stay silent and `lastActionErrorView` stays clean
  // (the user's mutation succeeded) while `errorView` is never written
  // from a silent refresh.
  it('does NOT promote a failed post-action refresh (releaseFunds / deposit) to errorView', async () => {
    // Minimal currentTrade stub — only `tradeId` is needed to make the
    // `if (get().currentTrade)` gate inside releaseFunds/deposit fire
    // so the silent-refresh branch runs.
    const baseTrade = {
      tradeId: 'trade-1',
      status: 'PENDING',
    } as any;

    // ----- releaseFunds path -----
    act(() => {
      useTradeStore.setState({ currentTrade: baseTrade });
    });
    mockRelease.mockResolvedValueOnce({ unsignedXdr: 'stub-xdr' });
    mockGet.mockRejectedValueOnce(
      new AdminApiError({ code: NETWORK_ERROR_CODE, message: 'timed out' }),
    );
    await act(async () => {
      await useTradeStore.getState().releaseFunds('trade-1');
    });

    let state = useTradeStore.getState();
    expect(state.errorView).toBeNull();
    expect(state.lastActionErrorView).toBeNull();
    expect(state.isLoading).toBe(false);

    // ----- deposit path (same invariant) -----
    act(() => {
      useTradeStore.setState({ currentTrade: baseTrade });
    });
    mockDeposit.mockResolvedValueOnce({ unsignedXdr: 'stub-xdr' });
    mockGet.mockRejectedValueOnce(
      new AdminApiError({ code: NETWORK_ERROR_CODE, message: 'timed out' }),
    );
    await act(async () => {
      await useTradeStore.getState().deposit('trade-1');
    });

    state = useTradeStore.getState();
    expect(state.errorView).toBeNull();
    expect(state.lastActionErrorView).toBeNull();
    expect(state.isLoading).toBe(false);
  });
});

describe('useTradeStore — cached trade detail fallback', () => {
  beforeEach(() => {
    resetStore();
    jest.clearAllMocks();
    mockCacheTradeDetail.mockResolvedValue(undefined);
    mockGetCachedTradeDetail.mockResolvedValue(null);
  });

  it('caches a fresh trade detail and clears the cached flag', async () => {
    const liveTrade = makeTrade();
    mockGet.mockResolvedValueOnce(liveTrade);
    act(() => {
      useTradeStore.setState({ currentTrade: makeTrade(), currentTradeIsCached: true });
    });

    await act(async () => {
      await useTradeStore.getState().fetchTrade('trade-1');
    });

    const state = useTradeStore.getState();
    expect(state.currentTrade).toEqual(liveTrade);
    expect(state.currentTradeIsCached).toBe(false);
    expect(mockCacheTradeDetail).toHaveBeenCalledWith(liveTrade);
  });

  it('falls back to cached details when the first fetch fails', async () => {
    const cachedTrade = makeTrade({ status: 'IN_TRANSIT', amountUsdc: '250' });
    mockGet.mockRejectedValueOnce(
      new AdminApiError({ code: NETWORK_ERROR_CODE, message: 'offline' }),
    );
    mockGetCachedTradeDetail.mockResolvedValueOnce(cachedTrade);

    await act(async () => {
      await useTradeStore.getState().fetchTrade('trade-1');
    });

    const state = useTradeStore.getState();
    expect(state.currentTrade).toEqual(cachedTrade);
    expect(state.currentTradeIsCached).toBe(true);
    expect(state.errorView).toBeNull();
    expect(state.isLoading).toBe(false);
  });

  it('keeps the load error when no cached detail exists', async () => {
    mockGet.mockRejectedValueOnce(
      new AdminApiError({ code: NETWORK_ERROR_CODE, message: 'offline' }),
    );
    mockGetCachedTradeDetail.mockResolvedValueOnce(null);

    await act(async () => {
      await useTradeStore.getState().fetchTrade('trade-1');
    });

    const state = useTradeStore.getState();
    expect(state.currentTrade).toBeNull();
    expect(state.currentTradeIsCached).toBe(false);
    expect(state.errorView?.code).toBe(NETWORK_ERROR_CODE);
  });

  it('keeps the load error when reading the cache throws', async () => {
    mockGet.mockRejectedValueOnce(
      new AdminApiError({ code: NETWORK_ERROR_CODE, message: 'offline' }),
    );
    mockGetCachedTradeDetail.mockRejectedValueOnce(new Error('sqlite unavailable'));

    await act(async () => {
      await useTradeStore.getState().fetchTrade('trade-1');
    });

    const state = useTradeStore.getState();
    expect(state.currentTrade).toBeNull();
    expect(state.currentTradeIsCached).toBe(false);
    expect(state.errorView?.code).toBe(NETWORK_ERROR_CODE);
  });

  it('does not fail a successful fetch when cache writing fails', async () => {
    const liveTrade = makeTrade();
    mockGet.mockResolvedValueOnce(liveTrade);
    mockCacheTradeDetail.mockRejectedValueOnce(new Error('disk full'));

    await act(async () => {
      await useTradeStore.getState().fetchTrade('trade-1');
    });

    expect(useTradeStore.getState().currentTrade).toEqual(liveTrade);
    expect(useTradeStore.getState().currentTradeIsCached).toBe(false);
    expect(useTradeStore.getState().errorView).toBeNull();
  });

  it('does not replace the live trade with cache after a silent refresh fails', async () => {
    const liveTrade = makeTrade({ status: 'IN_TRANSIT' });
    act(() => {
      useTradeStore.setState({ currentTrade: liveTrade, currentTradeIsCached: false });
    });
    mockGet.mockRejectedValueOnce(
      new AdminApiError({ code: NETWORK_ERROR_CODE, message: 'offline' }),
    );

    await act(async () => {
      await useTradeStore.getState().fetchTrade('trade-1', { silent: true });
    });

    expect(mockGetCachedTradeDetail).not.toHaveBeenCalled();
    expect(useTradeStore.getState().currentTrade).toEqual(liveTrade);
    expect(useTradeStore.getState().currentTradeIsCached).toBe(false);
  });
});
