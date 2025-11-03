/**
 * Strategy 2: Momentum Following
 * 
 * Buy when price is trending up
 * Sell when price is trending down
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
  LOOKBACK_PERIODS: 10,    // Look at last 10 price points
  MOMENTUM_THRESHOLD: 0.03, // 3% move required
  POSITION_SIZE: 15,        // 15% of capital per trade
};

function calculateMomentum(prices: number[]): number {
  if (prices.length < 2) return 0;
  const oldPrice = prices[0];
  const newPrice = prices[prices.length - 1];
  return (newPrice - oldPrice) / oldPrice;
}

export function shouldTrade(data: PriceData): TradeSignal {
  // Need enough history
  if (data.history.length < PARAMS.LOOKBACK_PERIODS) {
    return {
      shouldTrade: false,
      direction: null,
      size: 0,
      reason: 'Insufficient price history',
    };
  }

  // Get recent prices including current
  const recentPrices = [...data.history.slice(-PARAMS.LOOKBACK_PERIODS), data.current];
  const momentum = calculateMomentum(recentPrices);

  // Positive momentum - Buy signal
  if (momentum > PARAMS.MOMENTUM_THRESHOLD) {
    return {
      shouldTrade: true,
      direction: 'buy',
      size: PARAMS.POSITION_SIZE,
      reason: `Positive momentum: ${(momentum * 100).toFixed(2)}% over ${PARAMS.LOOKBACK_PERIODS} periods`,
    };
  }

  // Negative momentum - Sell signal
  if (momentum < -PARAMS.MOMENTUM_THRESHOLD) {
    return {
      shouldTrade: true,
      direction: 'sell',
      size: PARAMS.POSITION_SIZE,
      reason: `Negative momentum: ${(momentum * 100).toFixed(2)}% over ${PARAMS.LOOKBACK_PERIODS} periods`,
    };
  }

  // No clear momentum
  return {
    shouldTrade: false,
    direction: null,
    size: 0,
    reason: `Momentum too weak: ${(momentum * 100).toFixed(2)}%`,
  };
}

export const strategyName = 'Momentum Following';
export const strategyParams = PARAMS;

