/**
 * Strategy 3: Fixed Interval Trading
 * 
 * Trade at regular intervals regardless of price
 * Alternates between buying and selling
 */

export interface PriceData {
  current: number;
  history: number[];
  timestamp: number;
}

export interface TradeSignal {
  shouldTrade: boolean;
  direction: 'buy' | 'sell' | null;
  size: number;
  reason?: string;
}

const PARAMS = {
  INTERVAL_MS: 120_000,     // Trade every 2 minutes
  POSITION_SIZE: 20,        // 20% of capital per trade
};

// Track state across calls
let lastTradeTime = 0;
let nextDirection: 'buy' | 'sell' = 'buy';

export function shouldTrade(data: PriceData): TradeSignal {
  const currentTime = data.timestamp;
  const timeSinceLastTrade = currentTime - lastTradeTime;

  // Check if enough time has passed
  if (lastTradeTime === 0 || timeSinceLastTrade >= PARAMS.INTERVAL_MS) {
    const signal: TradeSignal = {
      shouldTrade: true,
      direction: nextDirection,
      size: PARAMS.POSITION_SIZE,
      reason: `Fixed interval trade (${timeSinceLastTrade}ms since last)`,
    };

    // Update state
    lastTradeTime = currentTime;
    nextDirection = nextDirection === 'buy' ? 'sell' : 'buy';

    return signal;
  }

  // Not time yet
  return {
    shouldTrade: false,
    direction: null,
    size: 0,
    reason: `Waiting for interval (${PARAMS.INTERVAL_MS - timeSinceLastTrade}ms remaining)`,
  };
}

// Reset function for new test runs
export function reset() {
  lastTradeTime = 0;
  nextDirection = 'buy';
}

export const strategyName = 'Fixed Interval';
export const strategyParams = PARAMS;

