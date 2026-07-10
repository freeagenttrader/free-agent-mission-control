// ============================================================================
// Free Agent Mission Control — Domain Types (single source of truth)
// Dependency-free TypeScript: runs in Deno (edge functions), Node, and RN.
// ============================================================================

export type AssetClass = "futures" | "stocks" | "options" | "crypto" | "forex";
export type Side = "BUY" | "SELL";
export type Direction = "BULLISH" | "BEARISH";
export type SignalMode = "signal_only" | "balanced" | "strict" | "luna_review" | "custom";
export type CheckStatus = "pass" | "warning" | "block" | "skipped" | "unknown";
export type RiskGrade = "A" | "B" | "C" | "D" | "F";
export type DecisionType = "approve_live" | "paper" | "reject" | "delay";
export type BrokerId =
  | "paper" | "mock" | "alpaca" | "ninjatrader" | "tradestation"
  | "tradovate" | "ibkr" | "crypto_exchange" | "robinhood";
export type OrderStatus =
  | "pending_approval" | "approved" | "sent" | "accepted" | "rejected"
  | "filled" | "partially_filled" | "cancelled" | "failed" | "paper_filled";

// ---------------------------------------------------------------- alerts ---

/** Raw TradingView alert payload — union of all template shapes. */
export interface RawAlert {
  asset_class: AssetClass;
  strategy?: string;
  timeframe?: string;
  alert_type?: string;
  session?: string;
  // futures / stocks / crypto / forex
  symbol?: string;
  contract?: string;
  side?: Side;
  entry?: number;
  stop?: number;
  target?: number;
  quantity?: number;
  quantity_type?: "shares" | "dollars" | "contracts" | "lots";
  position_size_percent?: number;
  lot_size?: number;
  // options
  underlying?: string;
  direction?: Direction;
  strategy_type?: string;           // long_call | long_put | ...
  expiration_rule?: string;         // "30-45 DTE"
  delta_min?: number;
  delta_max?: number;
  max_bid_ask_spread_percent?: number;
  entry_signal?: string;
  [key: string]: unknown;
}

/** Normalized, engine-validated signal — what the rest of the system consumes. */
export interface NormalizedSignal {
  assetClass: AssetClass;
  symbol: string;                   // canonical: "NQ", "AAPL", "BTC/USD", "EUR/USD"
  side: Side;
  strategyName: string;
  timeframe?: string;
  session?: string;
  entry?: number;
  stop?: number;
  target?: number;
  quantity: number;
  quantityType: "contracts" | "shares" | "dollars" | "lots" | "percent";
  riskPerUnit?: number;             // |entry - stop| in price terms
  estimatedRiskUsd?: number;        // engine-computed dollar risk
  rewardRiskRatio?: number;
  meta: Record<string, unknown>;    // asset-specific extras (tick size, delta range, pip value...)
  warnings: string[];
}

export interface EngineResult {
  ok: boolean;
  errors: string[];
  signal?: NormalizedSignal;
}

// ----------------------------------------------------------------- risk ----

export interface RiskRules {
  max_trades_per_day: number;
  max_trades_per_strategy: number;
  max_daily_loss: number;
  max_risk_per_trade: number;
  max_position_size: number;
  cooldown_after_loss_min: number;
  cooldown_after_win_streak: number | null;
  block_duplicates: boolean;
  block_news_window: boolean;
  news_window_before_min: number;
  news_window_after_min: number;
  avoid_earnings: boolean;
  avoid_low_volume_options: boolean;
  max_bid_ask_spread_pct: number;
  require_trend_alignment: boolean;
  require_volume_confirmation: boolean;
  approval_only: boolean;
  require_second_confirmation: boolean;
  custom_toggles: Record<string, boolean>;
}

// ------------------------------------------------------------- context -----

export interface Quote { price: number; prevClose?: number; volume?: number; avgVolume?: number; bid?: number; ask?: number; asOf: string; }
export interface TrendInfo { timeframe: string; direction: "up" | "down" | "sideways"; strength?: number; }
export interface NewsHeadline { headline: string; source: string; url?: string; sentiment?: string; publishedAt?: string; }
export interface EconomicEvent { event: string; country?: string; impact?: "low" | "medium" | "high"; eventTime: string; }
export interface InsiderTx { insiderName?: string; relationship?: string; type: "buy" | "sell"; shares?: number; valueUsd?: number; filedAt?: string; }
export interface EarningsInfo { nextEarningsDate?: string; daysUntil?: number; }
export interface OptionsLiquidity { avgSpreadPct?: number; totalOpenInterest?: number; totalVolume?: number; ivRank?: number; }
export interface VolatilityInfo { atrPct?: number; regime?: "low" | "normal" | "elevated" | "extreme"; }

export interface ContextSnapshot {
  symbol: string;
  quote?: Quote;
  trend?: TrendInfo[];
  news?: NewsHeadline[];
  economicEvents?: EconomicEvent[];
  insider?: InsiderTx[];
  earnings?: EarningsInfo;
  optionsLiquidity?: OptionsLiquidity;
  volatility?: VolatilityInfo;
  degraded: boolean;
  providersUsed: Record<string, string>;
}

// -------------------------------------------------------------- scoring ----

export interface RuleCheck { name: string; status: CheckStatus; points: number; detail?: string; }

export interface ScoreResult {
  score: number;                    // clamped 0..100 (raw may go negative → blocked)
  grade: RiskGrade;
  blocked: boolean;
  blockReasons: string[];
  checks: RuleCheck[];
}

export interface ScoringInput {
  signal: NormalizedSignal;
  context: ContextSnapshot;
  rules: RiskRules;
  mode: SignalMode;
  state: {
    tradesToday: number;
    tradesTodayForStrategy: number;
    dailyPnl: number;               // negative = loss
    lastLossAt?: string;
    consecutiveWins: number;
    isDuplicate: boolean;
    killSwitchActive: boolean;
    liveTradingEnabled: boolean;
    strategyRecentWinRate?: number; // 0..1 if known
  };
}

// ----------------------------------------------------------------- luna ----

export interface LunaInput {
  asset_class: AssetClass;
  symbol: string;
  side: Side;
  strategy: string;
  entry?: number;
  stop?: number;
  target?: number;
  rule_score: number;
  grade: RiskGrade;
  risk_level: string;
  mode: SignalMode;
  checks: { name: string; status: CheckStatus; detail?: string }[];
  context_notes: string[];          // sanitized human-readable context lines
}

export interface LunaOutput {
  summary: string;
  risk_level: string;
  recommended_user_action: string;
  warnings: string[];
  plain_english_reason: string;
}

export interface AIUsage { tokensIn: number; tokensOut: number; costUsd: number; }

// --------------------------------------------------------------- brokers ---

export interface BrokerCredentials { [key: string]: string; } // adapter-specific (encrypted at rest)

export interface OrderIntent {
  assetClass: AssetClass;
  symbol: string;                   // canonical; adapter maps it
  side: Side;
  quantity: number;
  orderType: "market" | "limit" | "stop" | "stop_limit";
  limitPrice?: number;
  stopPrice?: number;               // protective stop (bracket)
  targetPrice?: number;             // profit target (bracket)
  timeInForce?: "day" | "gtc" | "ioc";
  clientOrderId: string;            // = live_orders.id, idempotency key
}

export interface ValidationResult { ok: boolean; errors: string[]; }
export interface OrderPreview {
  ok: boolean;
  mappedSymbol: string;
  estimatedCost?: number;
  estimatedMargin?: number;
  buyingPower?: number;
  warnings: string[];
  errors: string[];
}
export interface PlacedOrder {
  ok: boolean;
  brokerOrderId?: string;
  status: OrderStatus;
  filledQty?: number;
  avgFillPrice?: number;
  raw?: unknown;
  error?: string;
}
export interface BrokerAccount { id: string; nickname?: string; currency: string; buyingPower?: number; equity?: number; }
export interface BrokerPosition { symbol: string; qty: number; avgPrice: number; unrealizedPnl?: number; }

export interface BrokerAdapter {
  readonly id: BrokerId;
  readonly displayName: string;
  readonly implemented: boolean;    // false for stubs
  supportsAssetClass(ac: AssetClass): boolean;
  supportsLive(): boolean;
  connect(creds: BrokerCredentials, env: "paper" | "live"): Promise<{ ok: boolean; error?: string }>;
  disconnect(): Promise<void>;
  refreshAuth(): Promise<{ ok: boolean; error?: string }>;
  getAccounts(): Promise<BrokerAccount[]>;
  getBalances(accountId: string): Promise<BrokerAccount | null>;
  getPositions(accountId: string): Promise<BrokerPosition[]>;
  getOpenOrders(accountId: string): Promise<PlacedOrder[]>;
  mapSymbol(symbol: string, ac: AssetClass): string;
  validateOrder(o: OrderIntent): ValidationResult;
  previewOrder(o: OrderIntent): Promise<OrderPreview>;
  placeOrder(o: OrderIntent): Promise<PlacedOrder>;
  cancelOrder(brokerOrderId: string): Promise<{ ok: boolean }>;
  getOrderStatus(brokerOrderId: string): Promise<PlacedOrder>;
}

export class NotImplementedError extends Error {
  constructor(broker: string, note?: string) {
    super(`${broker} adapter is not implemented yet.${note ? " " + note : ""}`);
  }
}

// ------------------------------------------------------------ providers ----

export interface MarketDataProvider {
  readonly name: string;
  getQuote(symbol: string, ac: AssetClass): Promise<Quote | null>;
  getTrend(symbol: string, ac: AssetClass, timeframes: string[]): Promise<TrendInfo[]>;
  getEarnings?(symbol: string): Promise<EarningsInfo | null>;
  getOptionsLiquidity?(underlying: string): Promise<OptionsLiquidity | null>;
}
export interface NewsProvider {
  readonly name: string;
  getHeadlines(symbol: string, lookbackHours: number): Promise<NewsHeadline[]>;
}
export interface EconomicCalendarProvider {
  readonly name: string;
  getEvents(fromISO: string, toISO: string, minImpact?: "low" | "medium" | "high"): Promise<EconomicEvent[]>;
}
export interface InsiderActivityProvider {
  readonly name: string;
  getRecentActivity(symbol: string, lookbackDays: number): Promise<InsiderTx[]>;
}
export interface AIProvider {
  readonly name: string;
  generateJson(systemPrompt: string, userPrompt: string): Promise<{ json: Record<string, unknown>; usage: AIUsage }>;
}

// ------------------------------------------------------------- utility -----

export function gradeForScore(score: number): RiskGrade {
  if (score >= 85) return "A";
  if (score >= 70) return "B";
  if (score >= 55) return "C";
  if (score >= 40) return "D";
  return "F";
}

export function riskLevelForGrade(g: RiskGrade): string {
  return { A: "Strong", B: "Valid", C: "Caution", D: "Risky", F: "Blocked / Manual Review" }[g];
}
