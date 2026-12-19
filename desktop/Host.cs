using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("COS(T)")]
[assembly: AssemblyProduct("COS(T)")]
[assembly: AssemblyDescription("计组与操作系统实验工作台")]
[assembly: AssemblyCompany("COS(T)")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: AssemblyFileVersion("1.1.0.0")]

namespace CostDesktop {
    internal static class Program {
        internal const string Identity = "COST.Lab.Desktop";

        [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
        static extern int SetCurrentProcessExplicitAppUserModelID(string name);
        [DllImport("user32.dll")]
        static extern bool ShowWindowAsync(IntPtr hwnd, int command);
        [DllImport("user32.dll")]
        static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")]
        static extern bool SetForegroundWindow(IntPtr hwnd);

        static void ActivateExisting() {
            using (var me = Process.GetCurrentProcess()) {
                for (int attempt=0; attempt<20; attempt++) {
                    foreach (var p in Process.GetProcessesByName(me.ProcessName)) {
                        using (p) {
                            try {
                                if (p.Id == me.Id || p.SessionId != me.SessionId ||
                                    !String.Equals(p.MainModule.FileName, Application.ExecutablePath, StringComparison.OrdinalIgnoreCase)) continue;
                                var hwnd = p.MainWindowHandle;
                                if (hwnd == IntPtr.Zero) continue;
                                if (IsIconic(hwnd)) ShowWindowAsync(hwnd, 9);
                                SetForegroundWindow(hwnd);
                                return;
                            } catch (InvalidOperationException) { }
                              catch (System.ComponentModel.Win32Exception) { }
                        }
                    }
                    Thread.Sleep(80);
                }
            }
        }

        [STAThread]
        static void Main() {
            bool first;
            string sid = WindowsIdentity.GetCurrent().User.Value;
            using (var gate = new Mutex(true, @"Local\"+Identity+"."+sid, out first)) {
                if (!first) { ActivateExisting(); return; }
                try {
                    SetCurrentProcessExplicitAppUserModelID(Identity);
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "COST", "WebView2");
                    using (var main = new LabWindow(profile)) Application.Run(main);
                } finally { gate.ReleaseMutex(); }
            }
        }
    }

    public class LabWindow : Form {
        const string Origin = "https://cost-lab.invalid";
        const string Home = Origin + "/index.html";
        const string Headers = "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n" +
            "X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n" +
            "Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
            "font-src data:; img-src data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n";
        readonly string profile;
        readonly WebView2 web;
        Rectangle previousBounds;
        FormWindowState previousState;
        bool full;
        bool failed;
        protected CoreWebView2 Core { get { return web.CoreWebView2; } }

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        public LabWindow(string profilePath) {
            profile = profilePath;
            Text = "COS(T)";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            BackColor = Color.FromArgb(12,17,25);
            StartPosition = FormStartPosition.CenterScreen;
            var area = Screen.PrimaryScreen.WorkingArea;
            using (var graphics = Graphics.FromHwnd(IntPtr.Zero)) {
                var scale = graphics.DpiX / 96f;
                SetMinimum(area,scale);
                Size = new Size(Math.Min((int)(area.Width*.9), (int)(1280*scale)),
                    Math.Min((int)(area.Height*.9), (int)(800*scale)));
            }
            DpiChanged += (sender,change) => SetMinimum(Screen.FromRectangle(change.SuggestedRectangle).WorkingArea, change.DeviceDpiNew / 96f);
            WindowState = FormWindowState.Maximized;
            web = new WebView2 { Dock=DockStyle.Fill, DefaultBackgroundColor=BackColor, AllowExternalDrop=false };
            Controls.Add(web);
        }

        void SetMinimum(Rectangle area, float scale) {
            MinimumSize = new Size(Math.Min(area.Width, (int)(460*scale)), Math.Min(area.Height, (int)(420*scale)));
        }

        protected override void OnHandleCreated(EventArgs e) {
            base.OnHandleCreated(e);
            int dark = 1;
            DwmSetWindowAttribute(Handle, 20, ref dark, 4);
        }

        protected override async void OnShown(EventArgs e) {
            base.OnShown(e);
            try {
                Directory.CreateDirectory(profile);
                var env = await CoreWebView2Environment.CreateAsync(null, profile);
                if (IsDisposed) return;
                await web.EnsureCoreWebView2Async(env);
                if (IsDisposed) return;
                var core = Core;
                var settings = core.Settings;
                settings.AreHostObjectsAllowed = false;
                settings.IsWebMessageEnabled = false;
                settings.AreDefaultContextMenusEnabled = false;
                settings.AreBrowserAcceleratorKeysEnabled = false;
                settings.AreDevToolsEnabled = false;
                settings.IsStatusBarEnabled = false;
                settings.IsPasswordAutosaveEnabled = false;
                settings.IsGeneralAutofillEnabled = false;
                settings.IsSwipeNavigationEnabled = false;

                // The course is a resource of this executable. No server or file-system URL.
                core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
                core.WebResourceRequested += (sender, req) => {
                    var uri = req.Request.Uri;
                    if (IsHome(uri) && req.Request.Method == "GET" && req.ResourceContext == CoreWebView2WebResourceContext.Document) {
                        req.Response = env.CreateWebResourceResponse(ReadResource("Lab.html"), 200, "OK", Headers);
                    } else if (!uri.StartsWith("data:", StringComparison.Ordinal) && !uri.StartsWith("blob:"+Origin+"/", StringComparison.Ordinal)) {
                        req.Response = env.CreateWebResourceResponse(null, 403, "Offline", "Content-Length: 0\r\n");
                    }
                };
                core.NavigationStarting += (sender, nav) => { nav.Cancel = !IsHome(nav.Uri); };
                core.NewWindowRequested += (sender, popup) => { popup.Handled = true; };
                core.PermissionRequested += (sender, permission) => {
                    // Let consecutive local exports reach Download. Each must still pass the
                    // blob, type and destination checks and its own native save picker.
                    bool local = permission.Uri == Origin+"/" || IsHome(permission.Uri);
                    bool export = local && permission.PermissionKind == CoreWebView2PermissionKind.MultipleAutomaticDownloads;
                    permission.SavesInProfile = false;
                    permission.State = export ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
                };
                core.ContainsFullScreenElementChanged += (sender, args) => ToggleFullScreen(core.ContainsFullScreenElement);
                core.DownloadStarting += Download;
                core.NavigationCompleted += (sender, nav) => {
                    if (!nav.IsSuccess && nav.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                        ReportError(new IOException("无法读取内置工作台 · "+nav.WebErrorStatus));
                    if (nav.IsSuccess && !IsDisposed) web.Focus();
                };
                core.ProcessFailed += (sender, problem) => {
                    if (problem.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                        problem.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                        ReportError(new IOException("工作台进程已停止，请重新打开 COS(T)。"));
                };
                using (var js = new StreamReader(ReadResource("Companion.js"), Encoding.UTF8)) {
                    await core.AddScriptToExecuteOnDocumentCreatedAsync(js.ReadToEnd());
                }
                if (IsDisposed) return;
                core.Navigate(Home);
                await AfterNavigate();
            } catch (Exception err) {
                if (!IsDisposed) ReportError(err);
            }
        }

        static bool IsHome(string uri) {
            return uri == Home || uri.StartsWith(Home+"#", StringComparison.Ordinal);
        }

        static Stream ReadResource(string name) {
            var stream = typeof(LabWindow).Assembly.GetManifestResourceStream(name);
            if (stream == null) throw new FileNotFoundException("安装文件不完整，请重新安装 COS(T)。", name);
            return stream;
        }

        protected virtual Task AfterNavigate() { return Task.FromResult(0); }

        protected virtual void ReportError(Exception err) {
            if (failed || IsDisposed || Disposing) return;
            failed = true;
            string info = err is WebView2RuntimeNotFoundException ?
                "请安装 Microsoft Edge WebView2 运行时（x64），再打开 COS(T)。" :
                "请检查 WebView2 运行时和本机存档目录是否可用。\n\n"+err.GetBaseException().Message;
            BeginInvoke(new Action(delegate {
                MessageBox.Show(this, info, "COS(T) · 无法打开工作台", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }));
        }

        void ToggleFullScreen(bool enter) {
            if (full == enter || IsDisposed || Disposing) return;
            full = enter;
            SuspendLayout();
            if (enter) {
                var screen = Screen.FromControl(this);
                previousState = WindowState;
                previousBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                WindowState = FormWindowState.Normal;
                FormBorderStyle = FormBorderStyle.None;
                Bounds = screen.Bounds;
            } else {
                FormBorderStyle = FormBorderStyle.Sizable;
                Bounds = previousBounds;
                WindowState = previousState;
            }
            ResumeLayout(true);
            web.Focus();
        }

        void Download(object sender, CoreWebView2DownloadStartingEventArgs args) {
            args.Handled = true;
            string name = Path.GetFileName(args.ResultFilePath);
            string ext = Path.GetExtension(name).ToLowerInvariant();
            if (!args.DownloadOperation.Uri.StartsWith("blob:"+Origin+"/", StringComparison.Ordinal) ||
                (ext != ".json" && ext != ".md")) {
                args.Cancel = true;
                return;
            }
            var hold = args.GetDeferral();
            BeginInvoke(new Action(delegate {
                try {
                    string target = SelectExport(name, ext);
                    if (String.IsNullOrEmpty(target)) { args.Cancel = true; return; }
                    args.ResultFilePath = target;
                    var job = args.DownloadOperation;
                    job.StateChanged += (s,e) => {
                        if (job.State == CoreWebView2DownloadState.Interrupted &&
                            job.InterruptReason != CoreWebView2DownloadInterruptReason.UserCanceled && !IsDisposed)
                            ExportProblem(job.InterruptReason.ToString());
                    };
                } catch (Exception error) {
                    args.Cancel = true;
                    ExportProblem(error.Message);
                } finally { hold.Complete(); }
            }));
        }

        protected virtual string SelectExport(string name, string extension) {
            using (var picker = new SaveFileDialog()) {
                picker.Title = extension == ".md" ? "保存实验记录" : "导出实验快照";
                picker.FileName = name;
                picker.DefaultExt = extension.Substring(1);
                picker.Filter = extension == ".md" ? "Markdown 实验记录 (*.md)|*.md" : "COS(T) 实验快照 (*.json)|*.json";
                picker.AddExtension = true;
                picker.OverwritePrompt = true;
                picker.RestoreDirectory = true;
                if (picker.ShowDialog(this) != DialogResult.OK) return null;
                if (String.Equals(Path.GetExtension(picker.FileName), extension, StringComparison.OrdinalIgnoreCase)) return picker.FileName;
                ExportProblem("文件名后缀应为 "+extension+"。");
                return null;
            }
        }

        protected virtual void ExportProblem(string reason) {
            if (!IsDisposed) BeginInvoke(new Action(delegate {
                MessageBox.Show(this, "文件未保存。请重新选择位置后再试。\n\n"+reason,
                    "COS(T) · 导出", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }));
        }
    }
}
