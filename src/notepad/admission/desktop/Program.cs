using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Net.Http.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace HumanReview;

record ServerRecord(int Port, string Token);
record Session(string DecisionToken);
record OpenRecord(string Path);
record Activation(string Action);
record Review(string Verdict, double Confidence, string Summary);
record Submission(string Id, string Scope, string Text, int Revision, string State, Review? Review, string? Kind, int ReviewRound = 0);
record Settings(string Visibility, bool AlwaysOnTop, bool Notifications, bool Badge, string Position);
record Snapshot(Submission[] Submissions, Settings Settings);

sealed class ReviewConnection(string stateFile, string scope) : IDisposable
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly HttpClient http = new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(3) };
    private ServerRecord? server;
    private string? decisionToken, openPath;
    public Uri? WidgetUri => server is null || openPath is null ? null : new Uri(Base + openPath.Split('?')[0] + "/widget");
    private string Base => $"http://127.0.0.1:{server!.Port}";

    public async Task<Snapshot> Refresh()
    {
        var next = JsonSerializer.Deserialize<ServerRecord>(await File.ReadAllTextAsync(stateFile), Json)
            ?? throw new IOException("Human Review is offline.");
        if (next != server)
        {
            server = next;
            decisionToken = null;
            openPath = null;
        }
        if (decisionToken is null)
        {
            openPath = (await Request<OpenRecord>(HttpMethod.Get, "/api/notepad/open?scope=" + Uri.EscapeDataString(scope))).Path;
            var route = openPath.Split('?')[0] + "/admission-session";
            decisionToken = (await Request<Session>(HttpMethod.Get, route)).DecisionToken;
        }
        return await Request<Snapshot>(HttpMethod.Get, "/api/notepad/admission");
    }

    public Task<Dictionary<string, JsonElement>> Decide(Submission item, string action, string feedback) =>
        Request<Dictionary<string, JsonElement>>(HttpMethod.Post, $"/api/notepad/admission/{item.Id}/decision",
            new { revision = item.Revision, reviewRound = item.ReviewRound, action, feedback });

    public async Task Open()
    {
        if (openPath is null || server is null) return;
        var activation = await Request<Activation>(HttpMethod.Post, "/api/notepad/window/activate?scope=" + Uri.EscapeDataString(scope) + "&route=needs-you");
        if (activation.Action == "launch")
            Process.Start(new ProcessStartInfo(Base + openPath.Replace("route=notepad", "route=needs-you").Replace("route=inbox", "route=needs-you")) { UseShellExecute = true });
    }

    internal async Task<T> Request<T>(HttpMethod method, string route, object? body = null)
    {
        using var request = new HttpRequestMessage(method, Base + route);
        request.Headers.Add("x-human-review-token", server!.Token);
        if (decisionToken is not null) request.Headers.Add("x-human-review-decision", decisionToken);
        if (body is not null) request.Content = JsonContent.Create(body);
        using var response = await http.SendAsync(request);
        if (!response.IsSuccessStatusCode)
        {
            if (response.StatusCode is System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.Forbidden)
                decisionToken = null;
            var error = await response.Content.ReadFromJsonAsync<Dictionary<string, string>>(Json);
            throw new IOException(error?.GetValueOrDefault("error") ?? "Review request failed.");
        }
        return await response.Content.ReadFromJsonAsync<T>(Json) ?? throw new IOException("Invalid server response.");
    }
    public void Dispose() => http.Dispose();
}

sealed partial class ReviewWidget : Form
{
    private readonly ReviewConnection connection;
    private readonly NotifyIcon tray = new() { Text = "Human Review", Visible = true, Icon = SystemIcons.Application };
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 2500 };
    private readonly WebView2 web = new() { Dock = DockStyle.Fill };
    private Settings settings = new("pending", true, true, true, "bottom-right");
    private HashSet<string>? seen;
    private Uri? widgetUri;
    private Icon? badgeIcon;
    private int pending, notificationRequests;
    private readonly string? smokeResult;
    private bool expanded, polling, shuttingDown, ready;

    public ReviewWidget(ReviewConnection connection, string? smokeResult = null)
    {
        this.connection = connection;
        this.smokeResult = smokeResult;
        Text = "Human Review";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.Dpi;
        Controls.Add(web);
        tray.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) ToggleExpanded(); };
        var menu = new ContextMenuStrip();
        menu.Items.Add("Review submissions", null, (_, _) => { expanded = true; ApplyLayout(); Activate(); });
        menu.Items.Add("Open Notepad", null, async (_, _) => await OpenNotepad());
        menu.Items.Add("Exit", null, (_, _) => { shuttingDown = true; Close(); });
        tray.ContextMenuStrip = menu;
        timer.Tick += async (_, _) => await Poll();
        Shown += async (_, _) => {
            try {
                var data = smokeResult is null ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HumanReview", "WidgetWebView")
                    : Path.Combine(Path.GetTempPath(), "HumanReviewWidgetSmoke-" + Guid.NewGuid());
                await web.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(userDataFolder: data));
                web.CoreWebView2.Settings.AreDevToolsEnabled = false;
                web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                web.CoreWebView2.Settings.AreHostObjectsAllowed = false;
                web.CoreWebView2.NavigationStarting += (_, e) => {
                    if (widgetUri is null || e.Uri != widgetUri.AbsoluteUri) e.Cancel = true;
                };
                web.CoreWebView2.NewWindowRequested += (_, e) => e.Handled = true;
                web.CoreWebView2.NavigationCompleted += async (_, e) => {
                    ready = e.IsSuccess;
                    if (ready) await SyncExpanded();
                };
                web.CoreWebView2.WebMessageReceived += async (_, e) => {
                    if (widgetUri is null || e.Source != widgetUri.AbsoluteUri) return;
                    var message = e.TryGetWebMessageAsString();
                    if (message == "toggle") ToggleExpanded();
                    else if (message == "minimize") { expanded = false; ApplyLayout(); }
                    else if (message == "open") await OpenNotepad();
                    else if (message.StartsWith("icon:") && message.Length < 20000) SetTrayIcon(message[5..]);
                };
                timer.Start();
                await Poll();
                if (smokeResult is not null) await RunUiSmoke();
            } catch (Exception error) {
                if (smokeResult is not null) { FinishSmoke(error.Message); return; }
                tray.Text = "Human Review: WebView2 unavailable";
                tray.ShowBalloonTip(5000, "Human Review", "Unable to initialize the review widget. Check the WebView2 runtime.", ToolTipIcon.Error);
                Hide();
            }
        };
        FormClosing += (_, e) => { if (!shuttingDown && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; expanded = false; ApplyLayout(); } };
        FormClosed += (_, _) => { timer.Stop(); tray.Visible = false; tray.Dispose(); badgeIcon?.Dispose(); connection.Dispose(); };
        ClientSize = new Size(156, 48);
    }

    private async Task OpenNotepad()
    {
        try { await connection.Open(); }
        catch (Exception) { tray.Text = "Human Review offline"; }
    }

    private void ToggleExpanded() { expanded = !expanded; ApplyLayout(); if (expanded) Activate(); }
    private async Task SyncExpanded()
    {
        if (ready && !shuttingDown)
            await web.ExecuteScriptAsync("window.hrWidgetExpanded?.(" + (expanded ? "true" : "false") + ")");
    }

    private void ApplyLayout()
    {
        TopMost = settings.AlwaysOnTop;
        var scale = DeviceDpi / 96.0;
        ClientSize = new Size((int)((expanded ? 420 : 156) * scale), (int)((expanded ? 480 : 48) * scale));
        var area = Screen.FromControl(this).WorkingArea;
        Location = new Point(settings.Position.EndsWith("left") ? area.Left + 12 : area.Right - Width - 12,
            settings.Position.StartsWith("top") ? area.Top + 12 : area.Bottom - Height - 12);
        bool visible = expanded || settings.Visibility == "always" || (settings.Visibility == "pending" && pending > 0);
        if (visible && !Visible) Show();
        else if (!visible && Visible) Hide();
        _ = SyncExpanded();
    }

    private async Task Poll()
    {
        if (polling || shuttingDown) return;
        polling = true;
        try
        {
            var snapshot = await connection.Refresh();
            settings = snapshot.Settings;
            var nextUri = connection.WidgetUri;
            if (nextUri != widgetUri && nextUri is not null) {
                ready = false;
                widgetUri = nextUri;
                web.Source = nextUri;
            }
            var ids = snapshot.Submissions.Where(item => item.State == "awaiting-human")
                .Select(item => item.Id + ":" + item.Revision + ":" + item.ReviewRound).ToHashSet();
            pending = ids.Count;
            if (settings.Notifications && seen is not null && ids.Except(seen).Any()) {
                tray.ShowBalloonTip(3500, "Human Review", $"{pending} submission(s) awaiting your decision.", ToolTipIcon.Info);
                notificationRequests++;
            }
            seen = ids;
            tray.Text = $"Human Review: {pending} pending";
            if (ready) await web.ExecuteScriptAsync("window.hrAdmission?.refresh()");
            ApplyLayout();
        }
        catch (Exception)
        {
            tray.Text = "Human Review offline";
        }
        finally { polling = false; }
    }

    [DllImport("user32.dll")] private static extern bool DestroyIcon(IntPtr handle);
    private void SetTrayIcon(string encoded)
    {
        try {
            using var stream = new MemoryStream(Convert.FromBase64String(encoded));
            using var bitmap = new Bitmap(stream);
            if (bitmap.Width != 32 || bitmap.Height != 32) return;
            var handle = bitmap.GetHicon();
            var icon = (Icon)Icon.FromHandle(handle).Clone();
            DestroyIcon(handle);
            tray.Icon = icon;
            badgeIcon?.Dispose();
            badgeIcon = icon;
        } catch (ArgumentException) { }
        catch (FormatException) { }
    }
}

static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length == 3 && args[2] == "--smoke")
        {
            using var check = new ReviewConnection(args[0], args[1]);
            try { _ = check.Refresh().GetAwaiter().GetResult(); return 0; }
            catch { return 1; }
        }
        if (args.Length == 4 && args[2] == "--ui-smoke") {
            var directory = Path.GetDirectoryName(args[0]);
            if (directory is null || !Path.GetFileName(directory).StartsWith("hr-widget-smoke-", StringComparison.Ordinal)
                || !File.Exists(Path.Combine(directory, "widget-smoke.fixture"))
                || Path.GetFullPath(args[3]) != Path.Combine(directory, "ui-smoke.json")) return 2;
            ApplicationConfiguration.Initialize();
            using var widget = new ReviewWidget(new ReviewConnection(args[0], args[1]), args[3]);
            Application.Run(widget);
            return File.Exists(args[3]) ? 0 : 1;
        }
        if (args.Length != 2) return 2;
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(args[0])));
        using var mutex = new Mutex(true, "Local\\HumanReviewWidget-" + hash, out var first);
        if (!first) return 0;
        ApplicationConfiguration.Initialize();
        Application.Run(new ReviewWidget(new ReviewConnection(args[0], args[1])));
        return 0;
    }
}
