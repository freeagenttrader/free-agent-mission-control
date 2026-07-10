import Link from "next/link";

const MARKETS = [
  { tag: "Futures", desc: "NQ, ES, CL and more — tick-aware sizing, session rules, prop-firm guards." },
  { tag: "Stocks", desc: "Shares & ETFs — earnings proximity, volume, insider activity, gap risk." },
  { tag: "Options", desc: "Calls & puts — delta, IV, spread and open-interest liquidity checks." },
  { tag: "Crypto", desc: "24/7 markets — percent-of-account sizing and volatility context." },
  { tag: "Forex", desc: "Majors & minors — pip math, session awareness, macro-news blackouts." },
];

const STEPS = [
  ["1", "Connect TradingView", "Paste your private webhook into any alert. Signals arrive here instantly."],
  ["2", "Set your rules", "Daily loss caps, trade limits, news filters — your guardrails, enforced automatically."],
  ["3", "Get Luna's brief", "Every signal is scored A–F and explained in plain English, with the risks up front."],
  ["4", "Approve or pass", "Paper trade, reject, delay, or route live to your broker. Nothing trades without you."],
  ["5", "Review performance", "A full track record and Luna's debrief help you trade with more discipline over time."],
];

const FEATURES = [
  ["TradingView Integration", "Your strategies, your alerts. A private webhook turns every TradingView alert into a structured, reviewable decision."],
  ["Luna Market Brief", "An AI analyst that reads the context and gives you the honest version — setup quality, news risk, and why a signal passed or got blocked. Luna explains. Luna never trades."],
  ["Risk Rules", "Daily loss limits, trade caps, cooldowns after losses, news blackouts, earnings avoidance, and a kill switch — enforced on the server, every order."],
  ["Paper Trading", "Always on, no broker required. Prove a strategy with realistic simulated fills before a dollar is at risk."],
  ["Broker Connections", "Alpaca and a NinjaTrader 8 bridge today, with TradeStation, Tradovate, and more on the way — all behind one safe adapter layer."],
  ["Live Trading Safety", "Live execution is opt-in and gated by a six-point checklist: terms, broker, admin approval, your own safety toggle, enabled markets, and kill switch."],
  ["Multi-Market Support", "Futures, stocks, options, crypto, and forex — each with an engine that understands its own risks and math."],
  ["Performance Debrief", "Win rate, strategy breakdown, best/worst windows, and Luna's plain-English notes on your trading discipline."],
];

const FAQ = [
  ["Is this financial advice?", "No. Free Agent Mission Control is decision-support software — signal management, market context, and risk controls for educational purposes. It is not a broker-dealer or investment adviser, and nothing here is a recommendation to buy or sell. You make every decision."],
  ["Does it place trades automatically?", "No. Nothing trades without your explicit approval. The platform prepares and checks trades; you approve, paper trade, reject, or delay. Live execution additionally requires a completed safety checklist and admin approval."],
  ["What brokers are supported?", "Paper trading (built-in, always available) and Alpaca work today, plus a NinjaTrader 8 bridge for futures. TradeStation, Tradovate, Interactive Brokers, and crypto exchanges are on the roadmap behind the same adapter framework."],
  ["Can I paper trade first?", "Yes — paper trading is always available and needs no broker. It's the recommended way to start, with realistic simulated fills so your track record is honest."],
  ["Does it work with TradingView?", "Yes. You get a private webhook URL to paste into TradingView alerts. Any strategy or indicator that can fire a webhook alert works, across all five markets."],
  ["What is Luna?", "Luna is the built-in AI analyst. She summarizes each signal, explains the risk checks in plain English, and writes a daily debrief. Luna is advisory only — she can't place, modify, or cancel trades."],
];

export default function Landing() {
  return (
    <main className="min-h-screen">
      <nav className="sticky top-0 z-40 border-b border-line bg-void/90 backdrop-blur flex items-center justify-between px-6 py-3">
        <div className="hud-title text-base">
          Free <span className="text-mission">Agent</span> <span className="text-intel">Mission Control</span>
        </div>
        <div className="flex gap-3">
          <Link href="/login" className="btn-neutral">Sign In</Link>
          <Link href="/signup" className="btn-primary">Request Access</Link>
        </div>
      </nav>

      {/* hero */}
      <section className="max-w-5xl mx-auto px-6 pt-16 pb-12 text-center">
        <div className="card hud-frame dotgrid p-8 md:p-14">
          <div className="section-label mb-4">Free Agent Trader</div>
          <h1 className="hud-title text-4xl md:text-6xl leading-tight">
            Turn TradingView alerts into<br /><span className="text-intel">controlled trade decisions.</span>
          </h1>
          <p className="text-muted text-lg max-w-2xl mx-auto mt-6">
            Mission Control receives your TradingView signals, checks them against your risk rules,
            adds Luna&apos;s market brief, and lets you approve paper or live trades with discipline —
            all in one command center. You stay in control.
          </p>
          <div className="flex flex-wrap gap-4 justify-center mt-8">
            <Link href="/signup" className="btn-primary text-base px-8 py-3">Request Access</Link>
            <Link href="/login" className="btn-intel text-base px-8 py-3">View Demo</Link>
          </div>
          <p className="text-xs text-muted mt-6">Decision-support software · Not financial advice · You approve every trade</p>
        </div>
      </section>

      {/* how it works */}
      <section className="max-w-5xl mx-auto px-6 py-14">
        <div className="section-label mb-6 text-center">How it works</div>
        <div className="grid md:grid-cols-5 gap-3">
          {STEPS.map(([n, title, desc]) => (
            <div key={n} className="card p-5">
              <div className="font-mono text-intel text-sm mb-2">{n}</div>
              <h3 className="font-bold text-sm mb-1">{title}</h3>
              <p className="text-muted text-xs">{desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* features */}
      <section className="max-w-5xl mx-auto px-6 py-14">
        <div className="section-label mb-6 text-center">Everything in one command center</div>
        <div className="grid md:grid-cols-2 gap-4">
          {FEATURES.map(([title, desc]) => (
            <div key={title} className="card p-5">
              <h3 className="font-bold">{title}</h3>
              <p className="text-muted text-sm mt-2">{desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* markets */}
      <section className="max-w-5xl mx-auto px-6 py-14">
        <div className="section-label mb-2 text-center">Supported markets</div>
        <p className="hud-title text-2xl mb-6 text-center">Five markets. One workflow.</p>
        <div className="grid md:grid-cols-5 gap-3">
          {MARKETS.map((m) => (
            <div key={m.tag} className="card p-4 text-center">
              <div className="font-bold text-intel">{m.tag}</div>
              <p className="text-muted text-xs mt-2">{m.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* trust & safety */}
      <section className="max-w-5xl mx-auto px-6 py-14">
        <div className="card p-8">
          <div className="section-label mb-4">Built for trust</div>
          <div className="grid md:grid-cols-3 gap-4 text-sm">
            {[
              ["You approve every trade", "The platform never trades on its own. Approve, paper, delay, or reject."],
              ["Admin-gated live access", "Live execution requires a completed checklist and Free Agent approval."],
              ["Kill switch", "Halt all live routing instantly — per user, broker, strategy, or market."],
              ["Full audit trail", "Every signal, decision, and order attempt is logged and reviewable."],
              ["Risk disclosures", "Clear, versioned disclosures for each market, acknowledged before live trading."],
              ["Encrypted credentials", "Broker keys and tokens are AES-256 encrypted and never shown in your browser."],
            ].map(([t, d]) => (
              <div key={t}>
                <div className="flex items-center gap-2 font-semibold"><span className="text-mission">✓</span> {t}</div>
                <p className="text-muted text-xs mt-1 ml-5">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* pricing */}
      <section className="max-w-5xl mx-auto px-6 py-14">
        <div className="section-label mb-2 text-center">Access tiers</div>
        <p className="hud-title text-2xl mb-6 text-center">Start free. Upgrade when you&apos;re ready.</p>
        <div className="grid md:grid-cols-4 gap-4">
          {[
            { name: "Starter", price: "$0", items: ["Paper trading", "1 strategy", "Core dashboard", "Demo mode"] },
            { name: "Pro", price: "$29/mo", items: ["5 strategies", "All alert modes", "Bring your own keys", "Luna basics"] },
            { name: "Power Trader", price: "$79/mo", items: ["Live execution", "Included data feeds", "Full Luna", "All brokers"], hot: true },
            { name: "Academy / Beta", price: "Invite", items: ["Cohort access", "Coach tools", "Priority support"] },
          ].map((p) => (
            <div key={p.name} className={`card p-6 ${p.hot ? "border-intel/50 shadow-glow-cyan" : ""}`}>
              {p.hot && <span className="chip-classified mb-3">Most popular</span>}
              <h3 className="font-bold">{p.name}</h3>
              <div className="font-mono text-2xl font-bold mt-1">{p.price}</div>
              <ul className="text-muted text-sm mt-4 space-y-1.5">{p.items.map((i) => <li key={i}>· {i}</li>)}</ul>
            </div>
          ))}
        </div>
        <p className="text-center text-xs text-muted mt-4">Placeholder pricing during private beta.</p>
      </section>

      {/* FAQ */}
      <section className="max-w-3xl mx-auto px-6 py-14">
        <div className="section-label mb-6 text-center">Frequently asked</div>
        <div className="space-y-3">
          {FAQ.map(([q, a]) => (
            <details key={q} className="card p-4">
              <summary className="font-semibold cursor-pointer">{q}</summary>
              <p className="text-muted text-sm mt-2">{a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="max-w-3xl mx-auto px-6 py-16 text-center">
        <div className="card hud-frame dotgrid p-10">
          <h2 className="hud-title text-3xl">Ready to take control of your signals?</h2>
          <p className="text-muted mt-3">Free Agent Mission Control is in private beta. Request access and we&apos;ll get you set up.</p>
          <Link href="/signup" className="btn-primary text-base px-10 py-3 mt-6 inline-flex">Request Access</Link>
        </div>
      </section>

      <footer className="border-t border-line px-6 py-8 text-center text-muted text-xs max-w-4xl mx-auto space-y-2">
        <p>
          Free Agent Mission Control provides trade decision support, signal management, and market context for
          educational purposes. It is not a broker-dealer, investment adviser, or financial advisor. Trading futures,
          options, stocks, crypto, and forex involves substantial risk of loss. Past performance does not guarantee
          future results. You are solely responsible for your trading decisions and broker connections.
        </p>
        <p>Risk disclosures and terms are available in-app before enabling live trading. Draft — pending attorney review before public launch.</p>
      </footer>
    </main>
  );
}
