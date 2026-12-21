// MAXMIND for Windows: one file. It unpacks Node + the app once into %LOCALAPPDATA%\MAXMIND, starts the server on this
// computer only, and shows it in a frameless WebView2 window whose title bar is drawn by the page (public/js/desktop.js).
// Built with the C# compiler that ships with Windows (see desktop/build.js). TERMINAL builds the console version.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
#if !TERMINAL
using System.Drawing;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
#endif

static class Boot
{
    public static readonly string Home = Environment.GetEnvironmentVariable("MAXMIND_HOME") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MAXMIND");

    /// Unpacks the embedded payload when this version is not there yet. Returns the folder that holds node.exe.
    public static string Ensure(Action<string> status)
    {
        Assembly asm = Assembly.GetExecutingAssembly(); string ver;
        using (Stream s = asm.GetManifestResourceStream("payload.ver")) using (var r = new StreamReader(s)) ver = r.ReadToEnd().Trim();
        string dir = Path.Combine(Home, "app-" + ver), stamp = Path.Combine(dir, ".ok");
        if (File.Exists(stamp)) return dir;
        status("Preparing MAXMIND (first run only)...");
        Directory.CreateDirectory(Home); string tmp = dir + ".tmp" + Process.GetCurrentProcess().Id;
        using (Stream s = asm.GetManifestResourceStream("payload.zip")) using (var z = new ZipArchive(s, ZipArchiveMode.Read)) z.ExtractToDirectory(tmp);
        try { if (Directory.Exists(dir)) Directory.Delete(dir, true); Directory.Move(tmp, dir); } catch { if (!Directory.Exists(dir)) throw; try { Directory.Delete(tmp, true); } catch { } }
        File.WriteAllText(stamp, ver);
        foreach (string old in Directory.GetDirectories(Home, "app-*")) if (!old.Equals(dir, StringComparison.OrdinalIgnoreCase)) try { Directory.Delete(old, true); } catch { } // older versions not in use
        return dir;
    }
    public static string Quote(string a) { return "\"" + a.Replace("\\\"", "\\\\\"").Replace("\"", "\\\"") + (a.EndsWith("\\") ? "\\" : "") + "\""; }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, UIntPtr w, string l, uint f, uint t, out UIntPtr r);
    /// Puts a "maxmind" command in %LOCALAPPDATA%\MAXMIND\bin and that folder on this user's PATH (no admin needed),
    /// so the terminal version runs from any folder in a new terminal. Returns true the first time PATH is changed.
    public static bool InstallCommand(string dir)
    {
        if (Environment.GetEnvironmentVariable("MAXMIND_HOME") != null) return false; // a custom data folder (tests, portable use): leave PATH alone
        try
        {
            string bin = Path.Combine(Home, "bin"); Directory.CreateDirectory(bin);
            string cmd = "@echo off\r\nsetlocal\r\nif not defined MAXMIND_HOME set \"MAXMIND_HOME=" + Home + "\"\r\nset \"ALLOW_INSECURE_LOCAL=1\"\r\nset \"FORCE_COLOR=1\"\r\n\"" + Path.Combine(dir, "node.exe") + "\" \"" + Path.Combine(dir, "app", "bin", "terminal.js") + "\" %*\r\n";
            string f = Path.Combine(bin, "maxmind.cmd"); if (!File.Exists(f) || File.ReadAllText(f) != cmd) File.WriteAllText(f, cmd, new UTF8Encoding(false));
            using (var k = Microsoft.Win32.Registry.CurrentUser.CreateSubKey("Environment"))
            {
                string cur = (k.GetValue("Path", "", Microsoft.Win32.RegistryValueOptions.DoNotExpandEnvironmentNames) as string) ?? "";
                foreach (string part in cur.Split(';')) if (part.Trim().TrimEnd('\\').Equals(bin, StringComparison.OrdinalIgnoreCase)) return false;
                k.SetValue("Path", cur.Length == 0 ? bin : cur.TrimEnd(';') + ";" + bin, Microsoft.Win32.RegistryValueKind.ExpandString);
            }
            UIntPtr r; SendMessageTimeout((IntPtr)0xffff, 0x1A, UIntPtr.Zero, "Environment", 2, 3000, out r); // tell open programs that PATH changed
            return true;
        }
        catch (Exception e) { try { File.AppendAllText(Path.Combine(Home, "launcher.log"), DateTime.Now + " command: " + e.Message + Environment.NewLine); } catch { } return false; }
    }

    // Every child process dies with the launcher, even if it crashes.
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string n);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr j, int c, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION i, uint l);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
    [StructLayout(LayoutKind.Sequential)] struct JOBOBJECT_BASIC_LIMIT_INFORMATION { public long a, b; public uint LimitFlags; public UIntPtr c, d; public uint e; public UIntPtr f; public uint g, h; }
    [StructLayout(LayoutKind.Sequential)] struct IO_COUNTERS { public ulong a, b, c, d, e, f; }
    [StructLayout(LayoutKind.Sequential)] struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION { public JOBOBJECT_BASIC_LIMIT_INFORMATION Basic; public IO_COUNTERS Io; public UIntPtr a, b, c, d; }
    static IntPtr job = IntPtr.Zero;
    public static void Tie(Process p)
    {
        if (job == IntPtr.Zero) { job = CreateJobObject(IntPtr.Zero, null); var i = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION(); i.Basic.LimitFlags = 0x2000; SetInformationJobObject(job, 9, ref i, (uint)Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION))); }
        AssignProcessToJobObject(job, p.Handle);
    }
}

#if TERMINAL
static class Program
{
    static int Main(string[] args)
    {
        try { Console.OutputEncoding = Encoding.UTF8; } catch { }
        string dir; try { dir = Boot.Ensure(s => Console.Error.WriteLine(s)); } catch (Exception e) { Console.Error.WriteLine("Could not unpack MAXMIND: " + e.Message); return 1; }
        if (Boot.InstallCommand(dir)) Console.Error.WriteLine("\u2714 The \"maxmind\" command is installed. In any new terminal, go to a folder and type: maxmind\n");
        var sb = new StringBuilder(Boot.Quote(Path.Combine(dir, "app", "bin", "terminal.js")));
        foreach (string a in args) sb.Append(' ').Append(Boot.Quote(a));
        var psi = new ProcessStartInfo(Path.Combine(dir, "node.exe"), sb.ToString()) { UseShellExecute = false, WorkingDirectory = Environment.CurrentDirectory };
        psi.EnvironmentVariables["MAXMIND_HOME"] = Boot.Home; psi.EnvironmentVariables["ALLOW_INSECURE_LOCAL"] = "1"; psi.EnvironmentVariables["FORCE_COLOR"] = "1";
        Console.CancelKeyPress += (s, e) => e.Cancel = true; // Ctrl+C belongs to the terminal app (it stops the current task)
        Process p = Process.Start(psi); Boot.Tie(p); p.WaitForExit(); return p.ExitCode;
    }
}
#else
static class Program
{
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    public static int Port; public static string Token, Url, Folder; static Process node;

    [STAThread]
    static void Main(string[] args)
    {
        SetProcessDPIAware(); Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        Folder = args.Length > 0 && Directory.Exists(args[0]) ? Path.GetFullPath(args[0]) : null;
        Directory.CreateDirectory(Boot.Home); bool first; var one = new Mutex(true, "Local\\MAXMIND-desktop", out first);
        if (!first) { File.WriteAllText(Path.Combine(Boot.Home, "open-request.txt"), Folder ?? "*"); return; } // the open window picks this up
        var splash = new Splash(); splash.Show(); Application.DoEvents();
        string dir;
        try { dir = Boot.Ensure(s => { splash.Say(s); Application.DoEvents(); }); Boot.InstallCommand(dir); StartServer(dir, splash); }
        catch (Exception e) { splash.Close(); MessageBox.Show("MAXMIND could not start:\n\n" + e.Message + "\n\nLog: " + Path.Combine(Boot.Home, "server.log"), "MAXMIND AI", MessageBoxButtons.OK, MessageBoxIcon.Error); return; }
        string wv = Path.Combine(dir, "wv");
        AppDomain.CurrentDomain.AssemblyResolve += (s, e) => { string p = Path.Combine(wv, new AssemblyName(e.Name).Name + ".dll"); return File.Exists(p) ? Assembly.LoadFrom(p) : null; };
        bool ok = false;
        try { ok = Window.Run(wv, splash); } catch (Exception e) { ok = false; try { File.AppendAllText(Path.Combine(Boot.Home, "launcher.log"), DateTime.Now + " window: " + e + Environment.NewLine); } catch { } }
        if (!ok) Fallback(splash);
        try { if (!node.HasExited) node.Kill(); } catch { }
        GC.KeepAlive(one);
    }
    static int FreePort() { var l = new TcpListener(IPAddress.Loopback, 0); l.Start(); int p = ((IPEndPoint)l.LocalEndpoint).Port; l.Stop(); return p; }
    static void StartServer(string dir, Splash splash)
    {
        splash.Say("Starting..."); Port = FreePort(); var rnd = new byte[32]; using (var g = System.Security.Cryptography.RandomNumberGenerator.Create()) g.GetBytes(rnd); Token = BitConverter.ToString(rnd).Replace("-", "").ToLowerInvariant();
        var psi = new ProcessStartInfo(Path.Combine(dir, "node.exe"), Boot.Quote(Path.Combine(dir, "app", "desktop", "main.js"))) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, WorkingDirectory = Path.Combine(dir, "app") };
        var env = psi.EnvironmentVariables; env["MAXMIND_HOME"] = Boot.Home; env["PORT"] = Port.ToString(); env["HOST"] = "127.0.0.1"; env["MAXMIND_DESKTOP_TOKEN"] = Token; env["COOKIE_SECURE"] = "0"; env["ALLOW_INSECURE_LOCAL"] = "1";
        var log = new StreamWriter(Path.Combine(Boot.Home, "server.log"), false, Encoding.UTF8) { AutoFlush = true };
        node = Process.Start(psi); Boot.Tie(node);
        node.OutputDataReceived += (s, e) => { if (e.Data != null) lock (log) log.WriteLine(e.Data); }; node.ErrorDataReceived += (s, e) => { if (e.Data != null) lock (log) log.WriteLine(e.Data); };
        node.BeginOutputReadLine(); node.BeginErrorReadLine();
        var until = DateTime.Now.AddSeconds(60);
        while (DateTime.Now < until)
        {
            if (node.HasExited) throw new Exception("The server stopped (exit code " + node.ExitCode + ").");
            try { var rq = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + Port + "/api/health"); rq.Timeout = 1000; rq.Proxy = null; using (var r = rq.GetResponse()) { } break; } catch (WebException) { }
            Application.DoEvents(); Thread.Sleep(150);
        }
        Url = "http://127.0.0.1:" + Port + "/api/auth/desktop?t=" + Token + (Folder != null ? "&folder=" + Uri.EscapeDataString(Folder) : "");
    }
    public static string FolderUrl(string f) { return "http://127.0.0.1:" + Port + "/#/code?folder=" + Uri.EscapeDataString(f); }
    /// No WebView2 runtime: use Edge in app mode, still without an address bar.
    static void Fallback(Splash splash)
    {
        string edge = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe");
        splash.Close();
        if (!File.Exists(edge)) { Process.Start(Url); MessageBox.Show("MAXMIND is open in your browser. Close this box to stop it.", "MAXMIND AI"); return; }
        var p = Process.Start(new ProcessStartInfo(edge, "--app=" + Url + " --user-data-dir=" + Boot.Quote(Path.Combine(Boot.Home, "window")) + " --no-first-run") { UseShellExecute = false });
        p.WaitForExit();
    }
}

class Splash : Form
{
    readonly Label text;
    public Splash()
    {
        FormBorderStyle = FormBorderStyle.None; StartPosition = FormStartPosition.CenterScreen; BackColor = Color.FromArgb(12, 9, 22); ShowInTaskbar = true; Text = "MAXMIND AI";
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        float k = CreateGraphics().DpiX / 96f; Size = new Size((int)(360 * k), (int)(150 * k));
        var title = new Label { Text = "MAXMIND AI", ForeColor = Color.FromArgb(196, 181, 253), Font = new Font("Segoe UI Semibold", 18f), AutoSize = false, TextAlign = ContentAlignment.MiddleCenter, Dock = DockStyle.Top, Height = (int)(80 * k) };
        text = new Label { Text = "Starting...", ForeColor = Color.FromArgb(160, 150, 190), Font = new Font("Segoe UI", 10f), AutoSize = false, TextAlign = ContentAlignment.TopCenter, Dock = DockStyle.Fill };
        Controls.Add(text); Controls.Add(title);
    }
    public void Say(string s) { text.Text = s; text.Refresh(); }
}

static class Window
{
    [MethodImpl(MethodImplOptions.NoInlining)]
    public static bool Run(string wv, Splash splash)
    {
        CoreWebView2Environment.SetLoaderDllFolderPath(wv);
        string ver = null; try { ver = CoreWebView2Environment.GetAvailableBrowserVersionString(); } catch { }
        if (string.IsNullOrEmpty(ver)) return false;
        var f = new MainForm(splash); Application.Run(f); return f.Shown2;
    }
}

class MainForm : Form
{
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int s);
    readonly WebView2 web = new WebView2(); Rectangle normal; bool big; readonly Splash splash; public bool Shown2; const int B = 4; FileSystemWatcher watch;

    public MainForm(Splash s)
    {
        splash = s; Text = "MAXMIND AI"; FormBorderStyle = FormBorderStyle.None; BackColor = Color.FromArgb(12, 9, 22); StartPosition = FormStartPosition.Manual; DoubleBuffered = true;
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        float k = CreateGraphics().DpiX / 96f; var wa = Screen.FromPoint(Cursor.Position).WorkingArea;
        var sz = new Size(Math.Min((int)(1280 * k), wa.Width - 40), Math.Min((int)(820 * k), wa.Height - 40)); Bounds = new Rectangle(wa.X + (wa.Width - sz.Width) / 2, wa.Y + (wa.Height - sz.Height) / 2, sz.Width, sz.Height); MinimumSize = new Size((int)(720 * k), (int)(480 * k));
        Padding = new Padding(B); web.Dock = DockStyle.Fill; web.DefaultBackgroundColor = BackColor; Controls.Add(web);
        Load += async (o, e) =>
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Boot.Home, "webview"));
            await web.EnsureCoreWebView2Async(env); var c = web.CoreWebView2;
            c.Settings.IsStatusBarEnabled = false; c.Settings.AreDevToolsEnabled = Environment.GetEnvironmentVariable("MAXMIND_DEVTOOLS") == "1"; c.Settings.IsZoomControlEnabled = true;
            c.WebMessageReceived += OnMessage;
            c.NewWindowRequested += (x, a) => { a.Handled = true; try { Process.Start(a.Uri); } catch { } };
            c.PermissionRequested += (x, a) => { if (a.Uri.StartsWith("http://127.0.0.1:" + Program.Port + "/") && (a.PermissionKind == CoreWebView2PermissionKind.Microphone || a.PermissionKind == CoreWebView2PermissionKind.ClipboardRead)) a.State = CoreWebView2PermissionState.Allow; };
            c.NavigationCompleted += (x, a) => { if (!Shown2) { Shown2 = true; splash.Close(); Activate(); } };
            c.Navigate(Program.Url);
            watch = new FileSystemWatcher(Boot.Home, "open-request.txt") { EnableRaisingEvents = true, SynchronizingObject = this };
            FileSystemEventHandler h = (x, a) => { string f = null; for (int i = 0; i < 5 && f == null; i++) try { f = File.ReadAllText(a.FullPath).Trim(); File.Delete(a.FullPath); } catch { Thread.Sleep(50); }
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal; Activate(); if (!string.IsNullOrEmpty(f) && f != "*") c.Navigate(Program.FolderUrl(f)); };
            watch.Created += h; watch.Changed += h;
        };
                Activated += (o, e) => Post("{\"focus\":true}"); Deactivate += (o, e) => Post("{\"focus\":false}");
    }
    void ToggleMax() { if (!big) { normal = Bounds; Bounds = Screen.FromHandle(Handle).WorkingArea; } else Bounds = normal; big = !big; Padding = new Padding(big ? 0 : B); Post("{\"state\":\"" + (big ? "maximized" : "normal") + "\"}"); }
    void Post(string json) { try { if (web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsJson(json); } catch { } }
    void OnMessage(object s, CoreWebView2WebMessageReceivedEventArgs e)
    {
        string j = e.WebMessageAsJson ?? ""; if (!e.Source.StartsWith("http://127.0.0.1:" + Program.Port + "/")) return;
        if (j.Contains("\"t\":\"drag\"")) { ReleaseCapture(); SendMessage(Handle, 0xA1, (IntPtr)2, IntPtr.Zero); }
        else if (j.Contains("\"t\":\"min\"")) WindowState = FormWindowState.Minimized;
        else if (j.Contains("\"t\":\"max\"")) ToggleMax();
        else if (j.Contains("\"t\":\"close\"")) Close();
        else if (j.Contains("\"t\":\"ready\"")) Post("{\"state\":\"" + (big ? "maximized" : "normal") + "\"}");
    }
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ClassStyle |= 0x20000; p.Style |= 0x00020000; return p; } } // drop shadow; taskbar click minimizes
    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); int round = 2; try { DwmSetWindowAttribute(Handle, 33, ref round, 4); } catch { } } // Windows 11 rounded corners
    protected override void WndProc(ref Message m)
    {
        base.WndProc(ref m);
        if (m.Msg == 0x84 && !big && WindowState == FormWindowState.Normal) // WM_NCHITTEST: resize from the 4px edge
        {
            Point p = PointToClient(new Point((short)((long)m.LParam & 0xFFFF), (short)(((long)m.LParam >> 16) & 0xFFFF))); int w = ClientSize.Width, h = ClientSize.Height;
            bool l = p.X < B, r = p.X >= w - B, t = p.Y < B, b = p.Y >= h - B;
            if (t && l) m.Result = (IntPtr)13; else if (t && r) m.Result = (IntPtr)14; else if (b && l) m.Result = (IntPtr)16; else if (b && r) m.Result = (IntPtr)17;
            else if (l) m.Result = (IntPtr)10; else if (r) m.Result = (IntPtr)11; else if (t) m.Result = (IntPtr)12; else if (b) m.Result = (IntPtr)15;
        }
    }
}
#endif
