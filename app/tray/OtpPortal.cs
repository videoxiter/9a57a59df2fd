using System;
using System.IO;
using System.Text;
using System.Drawing;
using System.Diagnostics;
using System.Windows.Forms;
using System.Threading.Tasks;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class OtpPortal : Form {
    const string SiteRoot = "https://videoxiter.github.io/9a57a59df2fd/";
    readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
    readonly ToolStrip tools = new ToolStrip { GripStyle = ToolStripGripStyle.Hidden };
    readonly ToolStripLabel status = new ToolStripLabel("Подключаемся…");
    readonly StreamReader input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
    string home;
    bool ready;

    static bool Allowed(string address) {
        Uri uri;
        return Uri.TryCreate(address, UriKind.Absolute, out uri) &&
            uri.AbsoluteUri.StartsWith(SiteRoot, StringComparison.Ordinal) &&
            uri.UserInfo.Length == 0 && !uri.AbsolutePath.Contains("%");
    }

    OtpPortal() {
        Text = "ОТП — личный кабинет";
        Size = new Size(1320, 900);
        MinimumSize = new Size(760, 550);
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
#if QA
        Opacity = 0;
        ShowInTaskbar = false;
#endif
        tools.Items.Add("Назад", null, (s,e) => { if (ready && view.CanGoBack) view.GoBack(); });
        tools.Items.Add("График", null, (s,e) => { if (ready) Navigate(home); });
        tools.Items.Add("Обновить", null, (s,e) => { if (ready) view.Reload(); });
        tools.Items.Add(status);
        Controls.Add(view);
        Controls.Add(tools);
        Shown += async (s,e) => {
            try { await StartViewer(); }
            catch { Environment.ExitCode = 2; Close(); }
        };
    }

    void Navigate(string url) {
        if (!Allowed(url)) throw new InvalidDataException();
        view.CoreWebView2.Navigate(url);
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    async Task StartViewer() {
        string slug = await input.ReadLineAsync();
        string token = await input.ReadLineAsync();
        string first = await input.ReadLineAsync();
        Guid id;
        if (slug == null || !Regex.IsMatch(slug, @"^(admin|[a-zA-Z0-9_-]{1,64})$") ||
            !Guid.TryParseExact(token, "D", out id) || !Allowed(first)) throw new InvalidDataException();
        home = SiteRoot + (slug == "admin" ? "1bceb335668c/schedule/" : "team/" + slug + "/graph/");
        string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OTP-Tray", "Portal");
#if QA
        data = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "test-data");
#endif
        var env = await CoreWebView2Environment.CreateAsync(null, data);
        var options = env.CreateCoreWebView2ControllerOptions();
        options.ProfileName = "otp" + Guid.NewGuid().ToString("N");
        options.IsInPrivateModeEnabled = true;
        await view.EnsureCoreWebView2Async(env, options);
        var core = view.CoreWebView2;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.IsWebMessageEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.NavigationStarting += (s,e) => {
            if (!Allowed(e.Uri)) { e.Cancel = true; return; }
            status.Text = "Загружаем…";
        };
        core.NewWindowRequested += (s,e) => {
            e.Handled = true;
            if (Allowed(e.Uri)) Navigate(e.Uri);
            else if (e.IsUserInitiated && e.Uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                try { Process.Start(new ProcessStartInfo(e.Uri) { UseShellExecute = true }); }
                catch { status.Text = "Не удалось открыть ссылку"; }
        };
        core.PermissionRequested += (s,e) => { e.State = CoreWebView2PermissionState.Deny; };
        // Однократная передача до запуска auth.js, только в верхний документ ОТП.
        string key = await core.AddScriptToExecuteOnDocumentCreatedAsync(
            "if(window===window.top && location.origin==='https://videoxiter.github.io' && location.pathname.startsWith('/9a57a59df2fd/'))" +
            "{localStorage.setItem('otp_sess_" + slug + "','" + id.ToString("D") + "');}");
        core.NavigationCompleted += (s,e) => {
            if (e.IsSuccess && key != null && Allowed(core.Source)) {
                core.RemoveScriptToExecuteOnDocumentCreated(key);
                key = null;
            }
            status.Text = e.IsSuccess ? "" : "Проверьте соединение и нажмите «Обновить»";
        };
#if QA
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (s,e) => {
            byte[] dataBytes = Encoding.UTF8.GetBytes("<html><body>QA</body></html>");
            e.Response = env.CreateWebResourceResponse(new MemoryStream(dataBytes),200,"OK","Content-Type: text/html");
        };
        core.NavigationCompleted += async (s,e) => {
            if (!e.IsSuccess) { Environment.ExitCode = 4; Close(); return; }
            string ok = await core.ExecuteScriptAsync("localStorage.getItem('otp_sess_" + slug + "')==='" + id + "'");
            Console.WriteLine(ok == "true" ? "READY" : "FAIL");
            Console.Out.Flush();
        };
#endif
        ready = true;
        Navigate(first);
        while (!IsDisposed) {
            var next = await input.ReadLineAsync();
            if (next == null) { Close(); return; }
            Navigate(next);
        }
    }

    [STAThread]
    static void Main() {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new OtpPortal());
    }
}
