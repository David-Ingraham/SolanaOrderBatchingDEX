/**
 * Strategy 5: Contrarian/Fade
 * 
 * Buy when price dumps sharply (fade the panic)
 * Sell when price pumps sharply (fade the euphoria)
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
  LOOKBACK_PERIODS: 3,      // Look at last 3 price points (recent spike)
  SPIKE_THRESHOLD: 0.07,    // 7% sharp move triggers signal
  POSITION_SIZE: 30,        // 30% of capital per trade (aggressive)
};

function calculateSharpMove(prices: number[]): number {
  if (prices.length < 2) return 0;
  const startPrice = prices[0];
  const endPrice = prices[prices.length - 1];
  return (endPrice - startPrice) / startPrice;
}

export function shouldTrade(data: PriceData): TradeSignal {
  // Need recent history
  if (data.history.length < PARAMS.LOOKBACK_PERIODS) {
    return {
      shouldTrade: false,
      direction: null,
      size: 0,
      reason: 'Insufficient price history',
    };
  }

  // Get very recent prices including current
  const recentPrices = [...data.history.slice(-PARAMS.LOOKBACK_PERIODS), data.current];
  const sharpMove = calculateSharpMove(recentPrices);

  // Sharp dump - Buy the dip (contrarian)
  if (sharpMove < -PARAMS.SPIKE_THRESHOLD) {
    return {
      shouldTrade: true,
      direction: 'buy',
      size: PARAMS.POSITION_SIZE,
      reason: `Fading dump: ${(sharpMove * 100).toFixed(2)}% drop (buying panic)`,
    };
  }

  // Sharp pump - Sell the top (contrarian)
  if (sharpMove > PARAMS.SPIKE_THRESHOLD) {
    return {
      shouldTrade: true,
      direction: 'sell',
      size: PARAMS.POSITION_SIZE,
      reason: `Fading pump: ${(sharpMove * 100).toFixed(2)}% rise (selling euphoria)`,
    };
  }

  // No sharp move
  return {
    shouldTrade: false,
    direction: null,
    size: 0,
    reason: `No sharp move detected: ${(sharpMove * 100).toFixed(2)}%`,
  };
}

export const strategyName = 'Contrarian';
export const strategyParams = PARAMS;

