using System.Text.Json;

namespace HumanReview;

sealed partial class ReviewWidget
{
    private static void Require(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    private async Task<bool> IsTrue(string expression) =>
        await web.ExecuteScriptAsync(expression) == "true";

    private async Task WaitFor(Func<Task<bool>> predicate, string label)
    {
        for (int attempt = 0; attempt < 160; attempt++) {
            if (await predicate()) return;
            await Task.Delay(50);
        }
        throw new InvalidOperationException("Timed out: " + label);
    }

    private async Task SettingsChange(object patch)
    {
        await connection.Request<JsonElement>(HttpMethod.Patch, "/api/notepad/admission/settings", patch);
        await Poll();
        await SyncExpanded();
    }

    private async Task Click(string selector)
    {
        Require(await IsTrue($"(()=>{{const el=document.querySelector({JsonSerializer.Serialize(selector)});if(!el||el.disabled)return false;el.click();return true}})()"), "Missing control: " + selector);
    }

    private void RequireLayout(bool large)
    {
        var scale = DeviceDpi / 96.0;
        Require(ClientSize.Width == (int)((large ? 420 : 156) * scale) &&
            ClientSize.Height == (int)((large ? 480 : 48) * scale), "Unexpected DPI-scaled client size");
        var area = Screen.FromControl(this).WorkingArea;
        Require(Location.X == (settings.Position.EndsWith("left") ? area.Left + 12 : area.Right - Width - 12) &&
            Location.Y == (settings.Position.StartsWith("top") ? area.Top + 12 : area.Bottom - Height - 12), "Incorrect widget position");
        Require(TopMost == settings.AlwaysOnTop, "Always-on-top mismatch");
    }

    private async Task RunUiSmoke()
    {
        timer.Stop();
        try {
            await WaitFor(async () => ready && await IsTrue("Boolean(window.hrAdmission && document.querySelector('.admission-card'))"), "WebView review card");
            Require(await IsTrue("Boolean(document.querySelector('.admission-card[data-slot=card]'))&&Boolean(document.querySelector('.admission-state[data-slot=badge]'))&&document.getElementById('widget-toggle').dataset.slot==='button'"), "Shared UIAble card, badge and button");
            Require(Visible && tray.Visible && pending == 1, "Initial pending visibility");
            RequireLayout(false);
            await WaitFor(() => Task.FromResult(badgeIcon is not null), "Tray icon message");
            await Click("#widget-toggle");
            await WaitFor(async () => expanded && await IsTrue("!document.getElementById('widget-panel').hidden"), "Native expand");
            RequireLayout(true);
            await Click(".admission-card-summary");
            await WaitFor(() => IsTrue("Boolean(document.querySelector('.admission-card[open],.admission-card-summary[aria-expanded=true]'))"), "Card disclosure");
            await Click("#widget-open");
            await Click("#widget-minimize");
            await WaitFor(async () => !expanded && await IsTrue("!document.getElementById('widget-toggle').hidden"), "Native minimize");
            RequireLayout(false);
            await SettingsChange(new { visibility = "tray", alwaysOnTop = false, position = "top-left", theme = "dark", badge = false });
            Require(!Visible && tray.Visible, "Tray-only visibility");
            RequireLayout(false);
            await WaitFor(() => IsTrue("document.documentElement.dataset.theme==='dark'&&document.getElementById('admission-count').hidden"), "Dark theme and disabled badge");
            await SettingsChange(new { visibility = "always", position = "bottom-left", theme = "light", badge = true });
            Require(Visible, "Always-visible mode");
            RequireLayout(false);
            await WaitFor(() => IsTrue("document.documentElement.dataset.theme==='light'&&!document.getElementById('admission-count').hidden"), "Light theme and enabled badge");
            await connection.Request<JsonElement>(HttpMethod.Post, "/api/notepad?scope=widget-smoke",
                new { author = "agent", text = "Synthetic notification fixture" });
            await Poll();
            Require(pending == 2 && notificationRequests == 1, "New pending revision notification");
            await Poll();
            Require(notificationRequests == 1, "Duplicate notification");
            await SettingsChange(new { notifications = false, visibility = "pending", position = "top-right", alwaysOnTop = true });
            RequireLayout(false);
            await connection.Request<JsonElement>(HttpMethod.Post, "/api/notepad?scope=widget-smoke",
                new { author = "agent", text = "Synthetic suppressed notification fixture" });
            await Poll();
            Require(pending == 3 && notificationRequests == 1, "Notification preference ignored");
            await Click("#widget-toggle");
            await WaitFor(async () => expanded && await IsTrue("!document.getElementById('widget-panel').hidden"), "Second expand");
            RequireLayout(true);
            Require(await IsTrue("document.querySelector('[data-decision-action=reevaluate]').disabled"), "Reevaluate disabled when reviewer is off");
            await SettingsChange(new { reviewerEnabled = true });
            await WaitFor(async () => (await connection.Refresh()).Submissions.Count(item => item.State == "awaiting-human") == 3, "Reviews after enabling reviewer");
            await Poll();
            if (!expanded) {
                await Click("#widget-toggle");
                await WaitFor(() => Task.FromResult(expanded), "Expand after enabling reviewer");
            }
            await WaitFor(() => IsTrue("Boolean(document.querySelector('[data-decision-action=reevaluate]:not([disabled])'))"), "Enabled reevaluation");
            if (!await IsTrue("document.querySelector('.admission-card-summary').getAttribute('aria-expanded')==='true'"))
                await Click(".admission-card-summary");
            var retryId = JsonSerializer.Deserialize<string>(await web.ExecuteScriptAsync("document.querySelector('.admission-short-id').title"));
            var initial = (await connection.Refresh()).Submissions.Single(item => item.Id == retryId);
            await Click(".admission-card:first-child [data-decision-action=reevaluate]");
            await WaitFor(async () => {
                var current = (await connection.Refresh()).Submissions.Single(item => item.Id == retryId);
                return current.State == "awaiting-human" && current.ReviewRound == initial.ReviewRound + 1 && current.Revision == initial.Revision && current.Text == initial.Text;
            }, "Native reevaluation");
            await Poll();
            // The actual page drives each revision-bound decision. No direct decision API call.
            foreach (var action in new[] { "approve", "decline", "regenerate" }) {
                await WaitFor(() => IsTrue("Boolean(document.querySelector('.admission-card'))"), "Pending card");
                if (!await IsTrue("Boolean(document.querySelector('.admission-card[open],.admission-card-summary[aria-expanded=true]'))"))
                    await Click(".admission-card-summary");
                var before = (await connection.Refresh()).Submissions.Count(item => item.State == "awaiting-human");
                var text = action switch { "approve" => "Approve", "decline" => "Decline", _ => "Regenerate" };
                Require(await IsTrue($"(()=>{{const card=document.querySelector('.admission-card[open],.admission-card:has(.admission-card-summary[aria-expanded=true])');const button=Array.from(card?.querySelectorAll('.admission-actions button')||[]).find(x=>x.textContent==={JsonSerializer.Serialize(text)});if(!button||button.disabled)return false;button.click();return true}})()"), "Decision action: " + action);
                await WaitFor(async () => (await connection.Refresh()).Submissions.Count(item => item.State == "awaiting-human") == before - 1, "Persisted " + action);
                await Poll();
            }
            Require(pending == 0, "Pending count after decisions");
            await Click("#widget-minimize");
            await WaitFor(() => Task.FromResult(!Visible && !expanded), "Hide when queue empty");
            FinishSmoke(null);
        } catch (Exception error) { FinishSmoke(error.Message); }
    }

    private void FinishSmoke(string? error)
    {
        File.WriteAllText(smokeResult!, JsonSerializer.Serialize(new { ok = error is null, error }));
        shuttingDown = true;
        Close();
    }
}
