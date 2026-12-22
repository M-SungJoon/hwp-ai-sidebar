using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace HwpAiSidebar
{
    internal static class HwpDocker
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);

        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_SHOWWINDOW = 0x0040;
        private const int SW_MINIMIZE = 6;
        private const int SW_RESTORE = 9;

        private sealed class DockConfig
        {
            public bool enabled = true;
            public string side = "right";
            public int width = 440;
        }

        [STAThread]
        private static int Main(string[] args)
        {
            string url = "http://127.0.0.1:18787/";
            string stateFile = "";
            string profileDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HwpAiSidebar", "edge-profile");
            string exactTitle = "한글 AI 검토 — 사이드바";
            int width = 440;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--url" && i + 1 < args.Length) url = args[++i];
                else if (args[i] == "--state-file" && i + 1 < args.Length) stateFile = args[++i];
                else if (args[i] == "--profile-dir" && i + 1 < args.Length) profileDir = args[++i];
                else if (args[i] == "--width" && i + 1 < args.Length) int.TryParse(args[++i], out width);
            }

            string edgePath = FindEdgeExecutable();
            if (string.IsNullOrEmpty(edgePath))
            {
                Console.Error.WriteLine("Microsoft Edge(msedge.exe)를 찾지 못했습니다.");
                return 1;
            }

            Directory.CreateDirectory(profileDir);

            // Edge 앱 모드로 사이드바 창 실행 (별도 프로필을 사용하여 독립 창/프로세스로 추적 가능)
            var psi = new ProcessStartInfo
            {
                FileName = edgePath,
                Arguments = string.Format("--app=\"{0}\" --user-data-dir=\"{1}\" --window-size={2},900 --no-first-run --no-default-browser-check", url, profileDir, width),
                UseShellExecute = false
            };

            var existingHwnds = new HashSet<IntPtr>();
            EnumWindows((hWnd, lParam) => { if (IsWindowVisible(hWnd)) existingHwnds.Add(hWnd); return true; }, IntPtr.Zero);

            Process edgeProc = Process.Start(psi);
            if (edgeProc == null) return 1;
            uint launchedPid = 0;
            try { launchedPid = (uint)edgeProc.Id; } catch { }

            // 사이드바 HWND 찾기 (최대 15초 대기)
            IntPtr sidebarHwnd = IntPtr.Zero;
            var sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < 15000)
            {
                sidebarHwnd = FindSidebarWindow(exactTitle, launchedPid, existingHwnds);
                if (sidebarHwnd != IntPtr.Zero) break;
                Thread.Sleep(150);
            }

            if (sidebarHwnd == IntPtr.Zero)
            {
                Console.Error.WriteLine("사이드바 창을 찾지 못해 도킹을 생략합니다.");
                return 0;
            }

            var json = new JavaScriptSerializer();
            DateTime lastStateRead = DateTime.MinValue;
            var cfg = new DockConfig { enabled = true, side = "right", width = width };

            IntPtr lastHwpHwnd = IntPtr.Zero;
            RECT lastTargetRect = new RECT();
            bool lastTopmost = false;
            bool minimizedByUs = false;

            while (IsWindow(sidebarHwnd))
            {
                try
                {
                    if (!string.IsNullOrEmpty(stateFile) && File.Exists(stateFile))
                    {
                        var wt = File.GetLastWriteTimeUtc(stateFile);
                        if (wt > lastStateRead)
                        {
                            lastStateRead = wt;
                            string raw = File.ReadAllText(stateFile, Encoding.UTF8);
                            var parsed = json.Deserialize<Dictionary<string, object>>(raw);
                            if (parsed != null)
                            {
                                if (parsed.ContainsKey("enabled")) cfg.enabled = Convert.ToBoolean(parsed["enabled"]);
                                if (parsed.ContainsKey("side")) cfg.side = Convert.ToString(parsed["side"]) ?? "right";
                                if (parsed.ContainsKey("width"))
                                {
                                    int w = Convert.ToInt32(parsed["width"]);
                                    if (w >= 340 && w <= 720) cfg.width = w;
                                }
                            }
                        }
                    }

                    if (!cfg.enabled)
                    {
                        if (lastTopmost)
                        {
                            SetWindowPos(sidebarHwnd, HWND_NOTOPMOST, 0, 0, 0, 0, 0x0001 | 0x0002 | SWP_NOACTIVATE);
                            lastTopmost = false;
                        }
                        Thread.Sleep(250);
                        continue;
                    }

                    IntPtr fg = GetForegroundWindow();
                    IntPtr hwpHwnd = FindActiveHangulWindow(fg, lastHwpHwnd);

                    if (hwpHwnd == IntPtr.Zero || !IsWindow(hwpHwnd))
                    {
                        if (lastTopmost)
                        {
                            SetWindowPos(sidebarHwnd, HWND_NOTOPMOST, 0, 0, 0, 0, 0x0001 | 0x0002 | SWP_NOACTIVATE);
                            lastTopmost = false;
                        }
                        Thread.Sleep(200);
                        continue;
                    }

                    lastHwpHwnd = hwpHwnd;

                    if (IsIconic(hwpHwnd))
                    {
                        if (fg != sidebarHwnd && !IsIconic(sidebarHwnd))
                        {
                            ShowWindow(sidebarHwnd, SW_MINIMIZE);
                            minimizedByUs = true;
                        }
                        Thread.Sleep(150);
                        continue;
                    }
                    else if (minimizedByUs && IsIconic(sidebarHwnd))
                    {
                        ShowWindow(sidebarHwnd, SW_RESTORE);
                        minimizedByUs = false;
                    }

                    RECT hwpRect;
                    if (!GetWindowRect(hwpHwnd, out hwpRect))
                    {
                        Thread.Sleep(120);
                        continue;
                    }

                    var screen = Screen.FromRectangle(new Rectangle(
                        hwpRect.Left, hwpRect.Top,
                        Math.Max(100, hwpRect.Right - hwpRect.Left),
                        Math.Max(100, hwpRect.Bottom - hwpRect.Top)));
                    var work = screen.WorkingArea;

                    int targetW = Math.Min(cfg.width, Math.Max(340, work.Width / 2));
                    int targetY = Math.Max(work.Top, hwpRect.Top);
                    int targetH = Math.Min(work.Bottom - targetY, Math.Max(420, hwpRect.Bottom - hwpRect.Top));
                    int targetX;

                    if (string.Equals(cfg.side, "left", StringComparison.OrdinalIgnoreCase))
                    {
                        targetX = hwpRect.Left - targetW + 7;
                        if (targetX < work.Left) targetX = work.Left;
                    }
                    else
                    {
                        targetX = hwpRect.Right - 7;
                        if (targetX + targetW > work.Right) targetX = work.Right - targetW;
                    }

                    bool shouldTopmost = (fg == hwpHwnd || fg == sidebarHwnd);
                    bool moved = (targetX != lastTargetRect.Left || targetY != lastTargetRect.Top ||
                                  targetW != (lastTargetRect.Right - lastTargetRect.Left) ||
                                  targetH != (lastTargetRect.Bottom - lastTargetRect.Top));

                    if (moved || shouldTopmost != lastTopmost)
                    {
                        SetWindowPos(
                            sidebarHwnd,
                            shouldTopmost ? HWND_TOPMOST : HWND_NOTOPMOST,
                            targetX, targetY, targetW, targetH,
                            SWP_NOACTIVATE | SWP_SHOWWINDOW);

                        lastTargetRect = new RECT
                        {
                            Left = targetX,
                            Top = targetY,
                            Right = targetX + targetW,
                            Bottom = targetY + targetH
                        };
                        lastTopmost = shouldTopmost;
                    }
                }
                catch { }

                Thread.Sleep(100);
            }

            return 0;
        }

        private static string FindEdgeExecutable()
        {
            string[] candidates = new[]
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe"
            };
            foreach (var c in candidates)
                if (File.Exists(c)) return c;
            return null;
        }

        private static IntPtr FindSidebarWindow(string exactTitle, uint preferredPid, HashSet<IntPtr> excludedHwnds)
        {
            IntPtr preferred = IntPtr.Zero;
            IntPtr fallback = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                if (excludedHwnds != null && excludedHwnds.Contains(hWnd)) return true;

                var cls = new StringBuilder(128);
                GetClassName(hWnd, cls, cls.Capacity);
                if (!string.Equals(cls.ToString(), "Chrome_WidgetWin_1", StringComparison.Ordinal)) return true;

                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                string procName = "";
                try
                {
                    using (var p = Process.GetProcessById((int)pid))
                        procName = p.ProcessName ?? "";
                }
                catch { return true; }
                if (!string.Equals(procName, "msedge", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(procName, "chrome", StringComparison.OrdinalIgnoreCase)) return true;

                var sb = new StringBuilder(512);
                GetWindowText(hWnd, sb, sb.Capacity);
                if (string.Equals((sb.ToString() ?? "").Trim(), exactTitle, StringComparison.Ordinal))
                {
                    if (preferredPid != 0 && pid == preferredPid)
                    {
                        preferred = hWnd;
                        return false;
                    }
                    if (fallback == IntPtr.Zero) fallback = hWnd;
                }
                return true;
            }, IntPtr.Zero);
            return preferred != IntPtr.Zero ? preferred : fallback;
        }

        private static IntPtr FindActiveHangulWindow(IntPtr fg, IntPtr preferred)
        {
            var hwpPids = new HashSet<uint>();
            foreach (var p in Process.GetProcessesByName("Hwp"))
                hwpPids.Add((uint)p.Id);

            if (hwpPids.Count == 0) return IntPtr.Zero;

            if (fg != IntPtr.Zero)
            {
                uint pid;
                GetWindowThreadProcessId(fg, out pid);
                if (hwpPids.Contains(pid) && IsWindowVisible(fg)) return fg;
            }

            if (preferred != IntPtr.Zero && IsWindow(preferred))
            {
                uint pid;
                GetWindowThreadProcessId(preferred, out pid);
                if (hwpPids.Contains(pid) && IsWindowVisible(preferred)) return preferred;
            }

            IntPtr first = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                if (hwpPids.Contains(pid))
                {
                    RECT r;
                    if (GetWindowRect(hWnd, out r) && (r.Right - r.Left) > 300 && (r.Bottom - r.Top) > 200)
                    {
                        first = hWnd;
                        return false;
                    }
                }
                return true;
            }, IntPtr.Zero);

            return first;
        }
    }
}
