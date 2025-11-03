/**
 * Strategy 4: Breakout Trading
 * 
 * Buy when price breaks above recent high
 * Sell when price breaks below recent low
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
  LOOKBACK_WINDOW: 20,      // Look at last 20 prices for range
  BREAKOUT_THRESHOLD: 0.01, // 1% above high or below low
  POSITION_SIZE: 25,        // 25% of capital per trade
};

function getHighLow(prices: number[]): { high: number; low: number } {
  if (prices.length === 0) return { high: 0, low: 0 };
  return {
    high: Math.max(...prices),
    low: Math.min(...prices),
  };
}

export function shouldTrade(data: PriceData): TradeSignal {
  // Need enough history
  if (data.history.length < PARAMS.LOOKBACK_WINDOW) {
    return {
      shouldTrade: false,
      direction: null,
      size: 0,
      reason: 'Insufficient price history',
    };
  }

  // Get recent range (not including current price)
  const recentPrices = data.history.slice(-PARAMS.LOOKBACK_WINDOW);
  const { high, low } = getHighLow(recentPrices);

  // Calculate breakout thresholds
  const breakoutHigh = high * (1 + PARAMS.BREAKOUT_THRESHOLD);
  const breakoutLow = low * (1 - PARAMS.BREAKOUT_THRESHOLD);

  // Upward breakout - Buy signal
  if (data.current >= breakoutHigh) {
    return {
      shouldTrade: true,
      direction: 'buy',
      size: PARAMS.POSITION_SIZE,
      reason: `Upward breakout: ${data.current.toFixed(2)} > ${breakoutHigh.toFixed(2)} (high was ${high.toFixed(2)})`,
    };
  }

  // Downward breakout - Sell signal
  if (data.current <= breakoutLow) {
    return {
      shouldTrade: true,
      direction: 'sell',
      size: PARAMS.POSITION_SIZE,
      reason: `Downward breakout: ${data.current.toFixed(2)} < ${breakoutLow.toFixed(2)} (low was ${low.toFixed(2)})`,
    };
  }

  // No breakout
  return {
    shouldTrade: false,
    direction: null,
    size: 0,
    reason: `No breakout (range: ${low.toFixed(2)} - ${high.toFixed(2)}, current: ${data.current.toFixed(2)})`,
  };
}

export const strategyName = 'Breakout';
export const strategyParams = PARAMS;

