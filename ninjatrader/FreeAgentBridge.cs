// ============================================================================
// FreeAgentBridge — NinjaTrader 8 Add-On for Free Agent Mission Control
// ----------------------------------------------------------------------------
// WHAT IT DOES
//   Polls your Mission Control account (via your private bridge token) for
//   trades YOU already approved in the app, submits them through the
//   NinjaTrader account you select, and reports fills/rejections back.
//   It never trades on its own: only user-approved, queued orders are pulled.
//
// INSTALL
//   1. NinjaTrader 8 → New → NinjaScript Editor → AddOns → right-click → New AddOn,
//      name it FreeAgentBridge, replace contents with this file, compile (F5).
//   2. Restart NT8. Control Center → New → Free Agent Bridge.
//   3. Paste your Bridge URL + Bridge Token from Mission Control → Brokers →
//      NinjaTrader 8, pick your NT8 account, click Start.
//
// SAFETY
//   - Market/limit entry with optional protective stop + target (OCO).
//   - Rejects orders for instruments it cannot resolve.
//   - Stops polling when you click Stop or close the window.
// ============================================================================

#region Using declarations
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using NinjaTrader.Cbi;
using NinjaTrader.Gui;
using NinjaTrader.Gui.Tools;
using NinjaTrader.NinjaScript;
#endregion

namespace NinjaTrader.NinjaScript.AddOns
{
    public class FreeAgentBridge : AddOnBase
    {
        private NTMenuItem menuItem;

        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                Description = "Free Agent Mission Control bridge — executes user-approved orders.";
                Name = "Free Agent Bridge";
            }
        }

        protected override void OnWindowCreated(Window window)
        {
            var cc = window as ControlCenter;
            if (cc == null) return;
            var newMenu = cc.FindFirst("ControlCenterMenuItemNew") as NTMenuItem;
            if (newMenu == null) return;
            menuItem = new NTMenuItem { Header = "Free Agent Bridge", Style = Application.Current.TryFindResource("MainMenuItem") as Style };
            menuItem.Click += (s, e) => Core.Globals.RandomDispatcher.BeginInvoke(new Action(() => new FreeAgentBridgeWindow().Show()));
            newMenu.Items.Add(menuItem);
        }

        protected override void OnWindowDestroyed(Window window)
        {
            if (menuItem != null && window is ControlCenter)
            {
                var newMenu = (window as ControlCenter).FindFirst("ControlCenterMenuItemNew") as NTMenuItem;
                if (newMenu != null && newMenu.Items.Contains(menuItem)) newMenu.Items.Remove(menuItem);
                menuItem = null;
            }
        }
    }

    public class FreeAgentBridgeWindow : NTWindow
    {
        private readonly TextBox urlBox = new TextBox { Text = "https://YOUR-PROJECT.supabase.co/functions/v1/nt8-bridge", Margin = new Thickness(4) };
        private readonly PasswordBox tokenBox = new PasswordBox { Margin = new Thickness(4) };
        private readonly ComboBox accountBox = new ComboBox { Margin = new Thickness(4) };
        private readonly Button startBtn = new Button { Content = "Start Bridge", Margin = new Thickness(4) };
        private readonly TextBlock statusText = new TextBlock { Text = "Stopped", Margin = new Thickness(4) };
        private readonly ListBox logList = new ListBox { Margin = new Thickness(4), Height = 220 };

        private DispatcherTimer timer;
        private static readonly HttpClient http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
        private readonly JavaScriptSerializer json = new JavaScriptSerializer();
        private Account account;
        private bool running;
        private readonly HashSet<string> seenOrders = new HashSet<string>();

        public FreeAgentBridgeWindow()
        {
            Caption = "Free Agent Bridge";
            Width = 520; Height = 480;

            var panel = new StackPanel { Margin = new Thickness(8) };
            panel.Children.Add(new TextBlock { Text = "Bridge URL" });
            panel.Children.Add(urlBox);
            panel.Children.Add(new TextBlock { Text = "Bridge Token (from Mission Control → Brokers → NinjaTrader)" });
            panel.Children.Add(tokenBox);
            panel.Children.Add(new TextBlock { Text = "NinjaTrader Account" });
            panel.Children.Add(accountBox);
            panel.Children.Add(startBtn);
            panel.Children.Add(statusText);
            panel.Children.Add(logList);
            Content = panel;

            lock (Account.All) foreach (var a in Account.All) accountBox.Items.Add(a.Name);
            if (accountBox.Items.Count > 0) accountBox.SelectedIndex = 0;

            startBtn.Click += (s, e) => { if (running) StopBridge(); else StartBridge(); };
            Closed += (s, e) => StopBridge();
        }

        private void Log(string msg)
        {
            Dispatcher.BeginInvoke(new Action(() =>
            {
                logList.Items.Insert(0, DateTime.Now.ToString("HH:mm:ss ") + msg);
                while (logList.Items.Count > 200) logList.Items.RemoveAt(logList.Items.Count - 1);
            }));
        }

        private void StartBridge()
        {
            lock (Account.All) account = Account.All.FirstOrDefault(a => a.Name == (string)accountBox.SelectedItem);
            if (account == null) { Log("Select a valid account first."); return; }
            running = true;
            startBtn.Content = "Stop Bridge";
            statusText.Text = "Running — polling every 3s";
            timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
            timer.Tick += async (s, e) => await Poll();
            timer.Start();
            Log("Bridge started on account " + account.Name);
        }

        private void StopBridge()
        {
            running = false;
            if (timer != null) { timer.Stop(); timer = null; }
            startBtn.Content = "Start Bridge";
            statusText.Text = "Stopped";
            Log("Bridge stopped.");
        }

        private async Task Poll()
        {
            if (!running) return;
            try
            {
                var req = new HttpRequestMessage(HttpMethod.Get, urlBox.Text.Trim());
                req.Headers.Add("x-bridge-token", tokenBox.Password.Trim());
                var res = await http.SendAsync(req);
                if (!res.IsSuccessStatusCode) { Log("Poll failed: HTTP " + (int)res.StatusCode); return; }
                var body = await res.Content.ReadAsStringAsync();
                var data = json.Deserialize<Dictionary<string, object>>(body);
                var orders = data.ContainsKey("orders") ? (System.Collections.ArrayList)data["orders"] : null;
                if (orders == null) return;

                foreach (Dictionary<string, object> o in orders)
                {
                    var orderId = (string)o["order_id"];
                    if (seenOrders.Contains(orderId)) continue;
                    seenOrders.Add(orderId);
                    var payload = (Dictionary<string, object>)o["payload"];
                    SubmitOrder(orderId, payload);
                }
            }
            catch (Exception ex) { Log("Poll error: " + ex.Message); }
        }

        private void SubmitOrder(string orderId, Dictionary<string, object> p)
        {
            try
            {
                var symbol = (string)p["symbol"];
                var side = (string)p["side"];
                var qty = Convert.ToInt32(p["quantity"]);

                // Resolve front-month contract for the base symbol (e.g. "NQ")
                var master = MasterInstrument.All.FirstOrDefault(m =>
                    m.Name == symbol && m.InstrumentType == InstrumentType.Future);
                if (master == null) { _ = Ack(orderId, false, 0, 0, "Instrument not found: " + symbol); return; }

                var instrument = master.GetNextExpiry(Core.Globals.Now) != Instrument.GetInstrument(symbol)?.Expiry
                    ? Instrument.GetInstrument(master.Name + " " + master.GetNextExpiry(Core.Globals.Now).ToString("MM-yy"))
                    : Instrument.GetInstrument(symbol);
                if (instrument == null) instrument = Instrument.GetInstrument(symbol);
                if (instrument == null) { _ = Ack(orderId, false, 0, 0, "Could not resolve contract for " + symbol); return; }

                var action = side == "BUY" ? OrderAction.Buy : OrderAction.Sell;
                var orderType = p.ContainsKey("limitPrice") && p["limitPrice"] != null ? OrderType.Limit : OrderType.Market;
                double limit = orderType == OrderType.Limit ? Convert.ToDouble(p["limitPrice"]) : 0;

                var entry = account.CreateOrder(instrument, action, orderType, OrderEntry.Manual,
                    TimeInForce.Day, qty, limit, 0, string.Empty, "FAMC-" + orderId, Core.Globals.MaxDate, null);

                account.OrderUpdate += (s, e) =>
                {
                    if (e.Order.Name != "FAMC-" + orderId) return;
                    if (e.OrderState == OrderState.Filled)
                    {
                        Log(symbol + " " + side + " x" + qty + " FILLED @ " + e.AverageFillPrice);
                        _ = Ack(orderId, true, e.AverageFillPrice, e.Filled, "filled");
                        SubmitProtection(instrument, side, qty, p, orderId);
                    }
                    else if (e.OrderState == OrderState.Rejected)
                    {
                        Log(symbol + " " + side + " REJECTED: " + e.Order.OrderState);
                        _ = Ack(orderId, false, 0, 0, "rejected by NT8/broker");
                    }
                };

                account.Submit(new[] { entry });
                Log("Submitted " + side + " " + qty + " " + instrument.FullName);
            }
            catch (Exception ex)
            {
                Log("Submit error: " + ex.Message);
                _ = Ack(orderId, false, 0, 0, ex.Message);
            }
        }

        private void SubmitProtection(Instrument instrument, string side, int qty, Dictionary<string, object> p, string orderId)
        {
            try
            {
                var exitAction = side == "BUY" ? OrderAction.Sell : OrderAction.Buy;
                var oco = "FAMC-OCO-" + orderId;
                var orders = new List<Order>();
                if (p.ContainsKey("stopPrice") && p["stopPrice"] != null)
                    orders.Add(account.CreateOrder(instrument, exitAction, OrderType.StopMarket, OrderEntry.Manual,
                        TimeInForce.Gtc, qty, 0, Convert.ToDouble(p["stopPrice"]), oco, "FAMC-STP-" + orderId, Core.Globals.MaxDate, null));
                if (p.ContainsKey("targetPrice") && p["targetPrice"] != null)
                    orders.Add(account.CreateOrder(instrument, exitAction, OrderType.Limit, OrderEntry.Manual,
                        TimeInForce.Gtc, qty, Convert.ToDouble(p["targetPrice"]), 0, oco, "FAMC-TGT-" + orderId, Core.Globals.MaxDate, null));
                if (orders.Count > 0) { account.Submit(orders); Log("Protective stop/target submitted (OCO)."); }
            }
            catch (Exception ex) { Log("Protection order error: " + ex.Message); }
        }

        private async Task Ack(string orderId, bool ok, double fillPrice, int qty, string message)
        {
            try
            {
                var req = new HttpRequestMessage(HttpMethod.Post, urlBox.Text.Trim());
                req.Headers.Add("x-bridge-token", tokenBox.Password.Trim());
                var payload = json.Serialize(new Dictionary<string, object>
                {
                    { "op", "ack" }, { "order_id", orderId }, { "ok", ok },
                    { "fillPrice", fillPrice }, { "qty", qty }, { "message", message },
                });
                req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
                await http.SendAsync(req);
            }
            catch (Exception ex) { Log("Ack error: " + ex.Message); }
        }
    }
}
