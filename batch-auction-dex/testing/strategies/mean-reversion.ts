/**
 * Strategy 1: Mean Reversion
 * 
 * Buy when price drops below moving average
 * Sell when price rises above moving average
 */

export interface PriceData {
  current: number;
  history: number[]; // Last N prices
  timestamp: number;
}

export interface TradeSignal {
  shouldTrade: boolean;
  direction: 'buy' | 'sell' | null;
  size: number; // Percentage of capital (0-100)
  reason?: string;
}

const PARAMS = {
  MA_WINDOW: 10,           // Moving average window
  BUY_THRESHOLD: 0.05,     // Buy when 5% below MA
  SELL_THRESHOLD: 0.05,    // Sell when 5% above MA
  POSITION_SIZE: 10,       // 10% of capital per trade
};

function calculateMA(prices: number[]): number {
  if (prices.length === 0) return 0;
  const sum = prices.reduce((a, b) => a + b, 0);
  return sum / prices.length;
}

export function shouldTrade(data: PriceData): TradeSignal {
  // Need enough history for moving average
  if (data.history.length < PARAMS.MA_WINDOW) {
    return {
      shouldTrade: false,
      direction: null,
      size: 0,
      reason: 'Insufficient price history',
    };
  }

  // Calculate moving average from recent history
  const recentPrices = data.history.slice(-PARAMS.MA_WINDOW);
  const ma = calculateMA(recentPrices);

  // Calculate deviation from MA
  const deviation = (data.current - ma) / ma;

  // Buy signal: Price dropped below MA
  if (deviation < -PARAMS.BUY_THRESHOLD) {
    return {
      shouldTrade: true,
      direction: 'buy',
      size: PARAMS.POSITION_SIZE,
      reason: `Price ${(deviation * 100).toFixed(2)}% below MA (${ma.toFixed(2)})`,
    };
  }

  // Sell signal: Price rose above MA
  if (deviation > PARAMS.SELL_THRESHOLD) {
    return {
      shouldTrade: true,
      direction: 'sell',
      size: PARAMS.POSITION_SIZE,
      reason: `Price ${(deviation * 100).toFixed(2)}% above MA (${ma.toFixed(2)})`,
    };
  }

  // No signal
  return {
    shouldTrade: false,
    direction: null,
    size: 0,
    reason: `Price within normal range (MA: ${ma.toFixed(2)}, deviation: ${(deviation * 100).toFixed(2)}%)`,
  };
}

export const strategyName = 'Mean Reversion';
export const strategyParams = PARAMS;

