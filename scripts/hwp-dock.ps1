param(
  [string]$Url = 'http://127.0.0.1:18787/',
  [string]$StateFile = '',
  [string]$ProfileDir = '',
  [int]$Width = 440,
  [switch]$AttachExisting
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$cs = @'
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
    public static class HwpDockerHost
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
        private static extern bool IsZoomed(IntPtr hWnd);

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

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

        [DllImport("user32.dll")]
        private static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);

        [DllImport("user32.dll")]
        private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll")]
        private static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        private static extern bool IsWindowArranged(IntPtr hWnd);

        [StructLayout(LayoutKind.Sequential)]
        private struct WINDOWPLACEMENT
        {
            public int Length;
            public int Flags;
            public int ShowCmd;
            public Point MinPosition;
            public Point MaxPosition;
            public RECT NormalPosition;
        }

        [DllImport("user32.dll")]
        private static extern bool SetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT lpwndpl);

        private const uint GW_OWNER = 4;
        private const uint GA_ROOT = 2;
        private const int GWL_STYLE = -16;
        private const int GWL_EXSTYLE = -20;
        private const int WS_MAXIMIZEBOX = 0x00010000;
        private const int WS_THICKFRAME = 0x00040000;
        private const int WS_EX_TOOLWINDOW = 0x00000080;

        private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);

        private const uint SWP_NOZORDER = 0x0004;
        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_SHOWWINDOW = 0x0040;
        private const uint WM_CLOSE = 0x0010;
        private const int SW_SHOWNOACTIVATE = 4;
        private const int SW_MAXIMIZE = 3;
        private const int SW_MINIMIZE = 6;
        private const int SW_RESTORE = 9;

        // 사이드바 자리를 내려고 폭을 줄인 한글 창과 원래 크기
        private sealed class SideFit
        {
            private const int Border = 7;
            private const int MinHwpWidth = 480;
            private const int MinSidebarWidth = 340;
            private IntPtr hwnd = IntPtr.Zero;
            private RECT original;
            private RECT fitted;
            private string side = "";
            private int width;
            private RECT lastSeen;
            private int sharedWidth; // 한글이 붙어 있던 자리를 나눠 쓸 때의 사이드바 폭 (0이면 한글 바깥쪽 옆자리)
            private RECT unshareable; // 최소 폭 때문에 나누지 못한 자리. 같은 자리에서 되풀이하지 않는다

            private static bool Near(RECT a, RECT b)
            {
                return Math.Abs(a.Left - b.Left) <= 24 && Math.Abs(a.Right - b.Right) <= 24 &&
                       Math.Abs(a.Top - b.Top) <= 24 && Math.Abs(a.Bottom - b.Bottom) <= 24;
            }

            public void Forget() { hwnd = IntPtr.Zero; sharedWidth = 0; unshareable = new RECT(); }

            public int SharedWidth { get { return sharedWidth; } }

            private static bool IsArranged(IntPtr h)
            {
                try { return IsWindowArranged(h); }
                catch (EntryPointNotFoundException) { return false; } // Windows 10 1903 미만
            }

            // Windows 스냅으로 붙였거나, 화면 옆면에 위아래로 꽉 차게 스냅 비율로 놓인 창인지
            private static bool IsSnapped(IntPtr h, RECT r, Rectangle work)
            {
                if (IsArranged(h)) return true;
                if (Math.Abs(r.Top - work.Top) > 8 || Math.Abs(r.Bottom - Border - work.Bottom) > 8) return false;
                int left = r.Left + Border, right = r.Right - Border;
                if (Math.Abs(left - work.Left) > 8 && Math.Abs(right - work.Right) > 8) return false;
                foreach (double ratio in new[] { 1 / 4.0, 1 / 3.0, 1 / 2.0, 2 / 3.0, 3 / 4.0 })
                    if (Math.Abs(right - left - work.Width * ratio) <= 8) return true;
                return false;
            }

            // 스냅된 창으로 남아 있으면 다음에 스냅하는 창이 사이드바 자리까지 채우므로 일반 창으로 바꾼다
            private static void Unsnap(IntPtr h, RECT r)
            {
                if (!IsArranged(h)) return;
                var p = new WINDOWPLACEMENT { Length = Marshal.SizeOf(typeof(WINDOWPLACEMENT)), ShowCmd = SW_SHOWNOACTIVATE, NormalPosition = r };
                SetWindowPlacement(h, ref p);
            }

            // 한글이 붙어 있는 자리 안에서 한글과 사이드바를 나눈다. 자리가 좁아 나눌 수 없으면 false
            private bool Share(IntPtr hwp, ref RECT rect, bool isLeft, int sidebarW)
            {
                RECT before = rect;
                int total = rect.Right - rect.Left - Border * 2;
                int sideW = Math.Min(sidebarW, total - MinHwpWidth);
                if (sideW < MinSidebarWidth || rect.Equals(unshareable)) return false;

                RECT next = rect;
                if (isLeft) next.Left += sideW; else next.Right -= sideW;
                Unsnap(hwp, next);
                Move(hwp, next);
                GetWindowRect(hwp, out rect);

                // 한글이 최소 폭 때문에 덜 줄었으면 사이드바가 그만큼 양보한다
                int actual = rect.Right - rect.Left;
                if (actual > next.Right - next.Left)
                {
                    sideW = before.Right - before.Left - actual;
                    if (sideW < MinSidebarWidth)
                    {
                        Move(hwp, before);
                        GetWindowRect(hwp, out rect);
                        unshareable = rect;
                        return false;
                    }
                    if (isLeft) next.Left = next.Right - actual; else next.Right = next.Left + actual;
                    Move(hwp, next);
                    GetWindowRect(hwp, out rect);
                }
                original = before;
                sharedWidth = sideW;
                return true;
            }

            // 사용자가 그 뒤로 옮기지 않았을 때만 원래 크기로 돌려놓는다
            public void Restore()
            {
                RECT now;
                if (hwnd != IntPtr.Zero && IsWindow(hwnd) && !IsIconic(hwnd) && !IsZoomed(hwnd) && GetWindowRect(hwnd, out now) && Near(now, fitted))
                    Move(hwnd, original);
                Forget();
            }

            private static void Move(IntPtr h, RECT r)
            {
                SetWindowPos(h, IntPtr.Zero, r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top, SWP_NOZORDER | SWP_NOACTIVATE);
            }

            // 한쪽에 붙인 한글은 그 자리를 사이드바와 나누고,
            // 그 밖의 한글은 옆에 사이드바 자리가 없을 때 모자란 만큼만 폭을 줄인다
            public void Apply(IntPtr hwp, ref RECT rect, Rectangle work, bool isLeft, int sidebarW)
            {
                string wantSide = isLeft ? "left" : "right";
                bool settled = rect.Equals(lastSeen) && GetAsyncKeyState(0x01) >= 0 && GetAsyncKeyState(0x02) >= 0;
                lastSeen = rect;
                if (!settled) return; // 끌거나 크기를 바꾸는 중에는 건드리지 않는다
                if (!rect.Equals(unshareable)) unshareable = new RECT();

                bool wasShared = false;
                if (hwnd != IntPtr.Zero)
                {
                    if (hwnd != hwp || !Near(rect, fitted)) Forget();
                    else if (side == wantSide && width == sidebarW) return;
                    else
                    {
                        wasShared = sharedWidth > 0;
                        Restore();
                        GetWindowRect(hwp, out rect);
                    }
                }

                if ((wasShared || IsSnapped(hwp, rect, work)) && Share(hwp, ref rect, isLeft, sidebarW))
                {
                    Remember(hwp, rect, wantSide, sidebarW);
                    return;
                }

                int edge = isLeft ? work.Left + sidebarW - Border : work.Right - sidebarW + Border;
                if (isLeft ? rect.Left >= edge : rect.Right <= edge) return;

                RECT before = rect;
                int w = rect.Right - rect.Left;
                int room = isLeft ? rect.Right - edge : edge - rect.Left;
                int max = work.Width - sidebarW + Border * 2;
                int newW = Math.Min(max, Math.Max(room, Math.Min(w, MinHwpWidth)));
                RECT next = rect;
                Place(ref next, isLeft, edge, newW);
                Move(hwp, next);
                GetWindowRect(hwp, out rect);

                // 한글이 최소 폭 때문에 덜 줄었으면 그 폭 그대로 옆으로 민다
                int actual = rect.Right - rect.Left;
                if (actual > newW && actual <= max)
                {
                    Place(ref next, isLeft, edge, actual);
                    Move(hwp, next);
                    GetWindowRect(hwp, out rect);
                }

                original = before;
                Remember(hwp, rect, wantSide, sidebarW);
            }

            private void Remember(IntPtr hwp, RECT rect, string wantSide, int sidebarW)
            {
                hwnd = hwp;
                fitted = rect;
                side = wantSide;
                width = sidebarW;
                lastSeen = rect;
            }

            private static void Place(ref RECT r, bool isLeft, int edge, int w)
            {
                r.Left = isLeft ? edge : edge - w;
                r.Right = r.Left + w;
            }
        }

        private sealed class DockConfig
        {
            public bool enabled = true;
            public string side = "right";
            public int width = 440;
            public long targetHwnd = 0;
            public string targetDocName = "";
        }

        public static int Run(string url, string stateFile, string profileDir, int width, bool attachExisting)
        {
            if (string.IsNullOrWhiteSpace(url)) url = "http://127.0.0.1:18787/";
            if (string.IsNullOrWhiteSpace(profileDir))
                profileDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HwpAiSidebar", "edge-profile");
            if (width < 340 || width > 720) width = 440;

            string exactTitle = "\uD55C\uAE00 AI \uAC80\uD1A0 \u2014 \uC0AC\uC774\uB4DC\uBC14";
            string browserPath = FindBrowserExecutable();
            if (string.IsNullOrEmpty(browserPath))
            {
                Console.Error.WriteLine("Microsoft Edge/Chrome\uB97C \uCC3E\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.");
                return 2;
            }
            string expectedProcName = Path.GetFileNameWithoutExtension(browserPath);

            // 이미 실행 중인 백엔드에 재연결 요청 시, 기존 사이드바 앱 창이 열려 있으면 그 창만 앞으로 활성화하고 종료
            if (attachExisting)
            {
                IntPtr alreadyOpen = FindSidebarWindow(exactTitle, "", 0, null);
                if (alreadyOpen != IntPtr.Zero)
                {
                    if (IsIconic(alreadyOpen)) ShowWindow(alreadyOpen, SW_RESTORE);
                    SetForegroundWindow(alreadyOpen);
                    return 0;
                }
            }

            Directory.CreateDirectory(profileDir);

            // 새 브라우저 창만 추적하기 위해 실행 직전 이미 열려 있는 모든 창 HWND 스냅샷
            var existingHwnds = SnapshotVisibleWindows();

            var psi = new ProcessStartInfo
            {
                FileName = browserPath,
                Arguments = string.Format("--app=\"{0}\" --user-data-dir=\"{1}\" --window-size={2},900 --no-first-run --no-default-browser-check", url, profileDir, width),
                UseShellExecute = false
            };

            Process browserProc = Process.Start(psi);
            if (browserProc == null) return 2;
            uint launchedPid = 0;
            try { launchedPid = (uint)browserProc.Id; } catch { }

            IntPtr sidebarHwnd = IntPtr.Zero;
            var sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < 20000)
            {
                sidebarHwnd = FindSidebarWindow(exactTitle, expectedProcName, launchedPid, existingHwnds);
                if (sidebarHwnd != IntPtr.Zero) break;
                Thread.Sleep(150);
            }

            if (sidebarHwnd == IntPtr.Zero)
            {
                Console.Error.WriteLine("\uC0AC\uC774\uB4DC\uBC14 \uCC3D\uC744 \uCC3E\uC9C0 \uBABB\uD574 \uB3C4\uD0B9\uC744 \uC0DD\uB7B5\uD569\uB2C8\uB2E4.");
                return 3;
            }

            CloseStaleSidebarWindows(sidebarHwnd, exactTitle, expectedProcName, existingHwnds);

            var json = new JavaScriptSerializer();
            DateTime lastStateRead = DateTime.MinValue;
            var cfg = new DockConfig { enabled = true, side = "right", width = width };

            IntPtr lastHwpHwnd = IntPtr.Zero;
            RECT lastTargetRect = new RECT();
            bool lastTopmost = false;
            bool minimizedByUs = false;
            bool dockedMaximized = false;
            IntPtr dockedMaximizedHwnd = IntPtr.Zero;
            string lastFittedSide = "";
            int lastFittedWidth = 0;
            RECT lastFittedHwpRect = new RECT();
            var sideFit = new SideFit();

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
                                if (parsed.ContainsKey("targetHwnd") && parsed["targetHwnd"] != null)
                                {
                                    cfg.targetHwnd = Convert.ToInt64(parsed["targetHwnd"]);
                                }
                                else
                                {
                                    cfg.targetHwnd = 0;
                                }
                                if (parsed.ContainsKey("targetDocName") && parsed["targetDocName"] != null)
                                {
                                    cfg.targetDocName = Convert.ToString(parsed["targetDocName"]) ?? "";
                                }
                                else
                                {
                                    cfg.targetDocName = "";
                                }
                            }
                        }
                    }

                    if (!cfg.enabled)
                    {
                        sideFit.Restore();
                        if (dockedMaximized && dockedMaximizedHwnd != IntPtr.Zero && IsWindow(dockedMaximizedHwnd) && !IsIconic(dockedMaximizedHwnd))
                        {
                            ShowWindow(dockedMaximizedHwnd, SW_MAXIMIZE);
                            dockedMaximized = false;
                            dockedMaximizedHwnd = IntPtr.Zero;
                        }
                        if (lastTopmost)
                        {
                            SetWindowPos(sidebarHwnd, HWND_NOTOPMOST, 0, 0, 0, 0, 0x0001 | 0x0002 | SWP_NOACTIVATE);
                            lastTopmost = false;
                        }
                        Thread.Sleep(250);
                        continue;
                    }

                    IntPtr fg = GetForegroundWindow();
                    IntPtr hwpHwnd = FindConnectedHangulWindow(cfg);

                    if (hwpHwnd == IntPtr.Zero || !IsWindow(hwpHwnd))
                    {
                        sideFit.Restore();
                        if (dockedMaximized && dockedMaximizedHwnd != IntPtr.Zero && IsWindow(dockedMaximizedHwnd) && !IsIconic(dockedMaximizedHwnd))
                        {
                            ShowWindow(dockedMaximizedHwnd, SW_MAXIMIZE);
                            dockedMaximized = false;
                            dockedMaximizedHwnd = IntPtr.Zero;
                        }
                        if (lastTopmost)
                        {
                            SetWindowPos(sidebarHwnd, HWND_NOTOPMOST, 0, 0, 0, 0, 0x0001 | 0x0002 | SWP_NOACTIVATE);
                            lastTopmost = false;
                        }
                        if (minimizedByUs && IsIconic(sidebarHwnd))
                        {
                            ShowWindow(sidebarHwnd, SW_RESTORE);
                            minimizedByUs = false;
                        }
                        lastHwpHwnd = IntPtr.Zero;
                        lastTargetRect = new RECT();
                        Thread.Sleep(200);
                        continue;
                    }

                    if (lastHwpHwnd != IntPtr.Zero && lastHwpHwnd != hwpHwnd)
                    {
                        sideFit.Restore();
                        if (dockedMaximized && dockedMaximizedHwnd == lastHwpHwnd && IsWindow(dockedMaximizedHwnd) && !IsIconic(dockedMaximizedHwnd))
                        {
                            ShowWindow(dockedMaximizedHwnd, SW_MAXIMIZE);
                        }
                        dockedMaximized = false;
                        dockedMaximizedHwnd = IntPtr.Zero;
                        lastTargetRect = new RECT();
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
                    bool isLeft = string.Equals(cfg.side, "left", StringComparison.OrdinalIgnoreCase);

                    // When Hangul is maximized (or side/width changes in split-maximized mode), split the work area cleanly between Hangul and sidebar
                    bool zoomed = IsZoomed(hwpHwnd);
                    bool needSplitFit = zoomed || (dockedMaximized && hwpHwnd == dockedMaximizedHwnd && (lastFittedSide != cfg.side || lastFittedWidth != targetW));

                    if (needSplitFit)
                    {
                        int hwpX = isLeft ? (work.Left + targetW - 7) : (work.Left - 7);
                        int hwpY = work.Top;
                        int hwpW = (work.Width - targetW) + 14;
                        int hwpH = work.Height + 7;

                        if (zoomed)
                        {
                            ShowWindow(hwpHwnd, SW_RESTORE);
                        }
                        SetWindowPos(hwpHwnd, IntPtr.Zero, hwpX, hwpY, hwpW, hwpH, SWP_NOZORDER | SWP_NOACTIVATE);
                        GetWindowRect(hwpHwnd, out hwpRect);

                        dockedMaximized = true;
                        dockedMaximizedHwnd = hwpHwnd;
                        lastFittedSide = cfg.side;
                        lastFittedWidth = targetW;
                        lastFittedHwpRect = hwpRect;
                        sideFit.Forget();
                    }
                    else if (dockedMaximized && hwpHwnd == dockedMaximizedHwnd)
                    {
                        if (Math.Abs(hwpRect.Left - lastFittedHwpRect.Left) > 24 ||
                            Math.Abs(hwpRect.Right - lastFittedHwpRect.Right) > 24 ||
                            Math.Abs(hwpRect.Top - lastFittedHwpRect.Top) > 24 ||
                            Math.Abs(hwpRect.Bottom - lastFittedHwpRect.Bottom) > 24)
                        {
                            dockedMaximized = false;
                            dockedMaximizedHwnd = IntPtr.Zero;
                        }
                    }

                    if (!dockedMaximized) sideFit.Apply(hwpHwnd, ref hwpRect, work, isLeft, targetW);

                    int targetX, targetY, targetH, actualW;
                    if (dockedMaximized && hwpHwnd == dockedMaximizedHwnd)
                    {
                        targetY = work.Top;
                        targetH = work.Height + 7;
                        actualW = targetW + 14;
                        targetX = isLeft ? (work.Left - 7) : (work.Right - targetW - 7);
                    }
                    else if (sideFit.SharedWidth > 0)
                    {
                        // 한글과 맞닿게 놓고, 보이지 않는 창 테두리만큼 겹친다
                        targetY = hwpRect.Top;
                        targetH = hwpRect.Bottom - hwpRect.Top;
                        actualW = sideFit.SharedWidth + 14;
                        targetX = isLeft ? hwpRect.Left - sideFit.SharedWidth : hwpRect.Right - 14;
                    }
                    else
                    {
                        actualW = targetW;
                        targetY = Math.Max(work.Top, hwpRect.Top);
                        targetH = Math.Min(work.Bottom - targetY, Math.Max(420, hwpRect.Bottom - hwpRect.Top));
                        if (isLeft)
                        {
                            targetX = hwpRect.Left - actualW + 7;
                            if (targetX < work.Left) targetX = work.Left;
                        }
                        else
                        {
                            targetX = hwpRect.Right - 7;
                            if (targetX + actualW > work.Right) targetX = work.Right - actualW;
                        }
                    }

                    bool shouldTopmost = (fg == sidebarHwnd || IsHangulForeground(fg, hwpHwnd));
                    bool moved = (targetX != lastTargetRect.Left || targetY != lastTargetRect.Top ||
                                  actualW != (lastTargetRect.Right - lastTargetRect.Left) ||
                                  targetH != (lastTargetRect.Bottom - lastTargetRect.Top));

                    if (moved || shouldTopmost != lastTopmost)
                    {
                        SetWindowPos(
                            sidebarHwnd,
                            shouldTopmost ? HWND_TOPMOST : HWND_NOTOPMOST,
                            targetX, targetY, actualW, targetH,
                            SWP_NOACTIVATE | SWP_SHOWWINDOW);

                        lastTargetRect = new RECT
                        {
                            Left = targetX,
                            Top = targetY,
                            Right = targetX + actualW,
                            Bottom = targetY + targetH
                        };
                        lastTopmost = shouldTopmost;
                    }
                }
                catch { }

                Thread.Sleep(120);
            }

            if (dockedMaximized && dockedMaximizedHwnd != IntPtr.Zero && IsWindow(dockedMaximizedHwnd) && !IsIconic(dockedMaximizedHwnd))
            {
                try { ShowWindow(dockedMaximizedHwnd, SW_MAXIMIZE); } catch { }
            }

            try { sideFit.Restore(); } catch { }

            return 0;
        }

        private static string FindBrowserExecutable()
        {
            string[] candidates = new[]
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
            };
            foreach (var c in candidates)
                if (File.Exists(c)) return c;
            return null;
        }

        private static HashSet<IntPtr> SnapshotVisibleWindows()
        {
            var set = new HashSet<IntPtr>();
            EnumWindows((hWnd, lParam) =>
            {
                if (IsWindowVisible(hWnd)) set.Add(hWnd);
                return true;
            }, IntPtr.Zero);
            return set;
        }

        private static bool IsSidebarBrowserWindow(IntPtr hWnd, string exactTitle, string expectedProcName, HashSet<IntPtr> excludedHwnds, out uint winPid)
        {
            winPid = 0;
            if (hWnd == IntPtr.Zero || !IsWindow(hWnd) || !IsWindowVisible(hWnd)) return false;
            if (excludedHwnds != null && excludedHwnds.Contains(hWnd)) return false;

            // 반드시 Edge/Chrome 최상위 창(Chrome_WidgetWin_1)이어야 함 (Antigravity·VSCode·탐색기 등 오인 차단)
            var cls = new StringBuilder(128);
            GetClassName(hWnd, cls, cls.Capacity);
            if (!string.Equals(cls.ToString(), "Chrome_WidgetWin_1", StringComparison.Ordinal)) return false;

            GetWindowThreadProcessId(hWnd, out winPid);
            string procName = "";
            try
            {
                using (var p = Process.GetProcessById((int)winPid))
                    procName = p.ProcessName ?? "";
            }
            catch
            {
                return false;
            }

            bool procOk = !string.IsNullOrEmpty(expectedProcName)
                ? string.Equals(procName, expectedProcName, StringComparison.OrdinalIgnoreCase)
                : (string.Equals(procName, "msedge", StringComparison.OrdinalIgnoreCase) || string.Equals(procName, "chrome", StringComparison.OrdinalIgnoreCase));
            if (!procOk) return false;

            // --app 모드는 제목이 정확히 "한글 AI 검토 — 사이드바" (일반 브라우저 탭의 " - Chrome"/" - Microsoft Edge" 접미사 없음)
            var sb = new StringBuilder(512);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = (sb.ToString() ?? "").Trim();
            return string.Equals(title, exactTitle, StringComparison.Ordinal);
        }

        // 업데이트나 비정상 종료 뒤에 남은 이전 사이드바 창을 닫는다.
        // 같은 프로필(=같은 브라우저 프로세스)의 창만 닫아, 다른 데이터 폴더로 띄운 사이드바는 건드리지 않는다
        private static void CloseStaleSidebarWindows(IntPtr current, string exactTitle, string expectedProcName, HashSet<IntPtr> existingHwnds)
        {
            uint currentPid;
            GetWindowThreadProcessId(current, out currentPid);
            foreach (var hWnd in existingHwnds)
            {
                uint pid;
                if (hWnd != current && IsSidebarBrowserWindow(hWnd, exactTitle, expectedProcName, null, out pid) && pid == currentPid)
                    PostMessage(hWnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            }
        }

        private static IntPtr FindSidebarWindow(string exactTitle, string expectedProcName, uint preferredPid, HashSet<IntPtr> excludedHwnds)
        {
            IntPtr preferredMatch = IntPtr.Zero;
            IntPtr fallbackMatch = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                uint pid;
                if (!IsSidebarBrowserWindow(hWnd, exactTitle, expectedProcName, excludedHwnds, out pid)) return true;
                if (preferredPid != 0 && pid == preferredPid)
                {
                    preferredMatch = hWnd;
                    return false;
                }
                if (fallbackMatch == IntPtr.Zero) fallbackMatch = hWnd;
                return true;
            }, IntPtr.Zero);
            return preferredMatch != IntPtr.Zero ? preferredMatch : fallbackMatch;
        }

        private static IntPtr checkedHwnd = IntPtr.Zero;
        private static uint checkedPid;
        private static bool checkedIsHangul;

        // 0.12초마다 불리므로 창이나 프로세스가 바뀔 때만 프로세스 이름을 확인한다
        private static bool IsHangulProcessWindow(IntPtr hWnd)
        {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == 0) return false;
            if (hWnd != checkedHwnd || pid != checkedPid)
            {
                bool isHangul;
                try
                {
                    using (var p = Process.GetProcessById((int)pid))
                        isHangul = string.Equals(p.ProcessName, "Hwp", StringComparison.OrdinalIgnoreCase);
                }
                catch { return false; } // 막 종료된 프로세스. 다음 차례에 다시 확인한다
                checkedHwnd = hWnd;
                checkedPid = pid;
                checkedIsHangul = isHangul;
            }
            return checkedIsHangul;
        }

        private static bool IsMainHangulWindow(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero || !IsWindow(hWnd) || !IsWindowVisible(hWnd)) return false;

            if (!IsHangulProcessWindow(hWnd)) return false;

            // Exclude owned popups/dialogs/message boxes
            if (GetWindow(hWnd, GW_OWNER) != IntPtr.Zero) return false;

            var cls = new StringBuilder(128);
            GetClassName(hWnd, cls, cls.Capacity);
            string className = cls.ToString();
            if (className.StartsWith("#327", StringComparison.Ordinal) ||
                string.Equals(className, "tooltips_class32", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
            if ((exStyle & WS_EX_TOOLWINDOW) != 0) return false;

            int style = GetWindowLong(hWnd, GWL_STYLE);
            if ((style & WS_MAXIMIZEBOX) == 0 && (style & WS_THICKFRAME) == 0) return false;

            if (!IsIconic(hWnd))
            {
                RECT r;
                if (!GetWindowRect(hWnd, out r) || (r.Right - r.Left) < 400 || (r.Bottom - r.Top) < 300)
                    return false;
            }

            return true;
        }

        private static bool IsHangulForeground(IntPtr fg, IntPtr mainHwpHwnd)
        {
            if (fg == IntPtr.Zero || mainHwpHwnd == IntPtr.Zero) return false;
            if (fg == mainHwpHwnd) return true;
            IntPtr root = GetAncestor(fg, GA_ROOT);
            if (root == mainHwpHwnd) return true;
            IntPtr cur = fg;
            for (int depth = 0; depth < 8 && cur != IntPtr.Zero; depth++)
            {
                if (cur == mainHwpHwnd) return true;
                cur = GetWindow(cur, GW_OWNER);
            }
            return false;
        }

        private static IntPtr FindConnectedHangulWindow(DockConfig cfg)
        {
            // No connected Hangul document -> stay as an independent free-floating window
            if (cfg == null || cfg.targetHwnd == 0) return IntPtr.Zero;

            IntPtr target = new IntPtr(cfg.targetHwnd);
            if (IsWindow(target))
            {
                IntPtr root = GetAncestor(target, GA_ROOT);
                if (root != IntPtr.Zero) target = root;
                if (IsMainHangulWindow(target)) return target;
            }

            return IntPtr.Zero;
        }
    }
}
'@

Add-Type -TypeDefinition $cs -ReferencedAssemblies @('System.Core', 'System.Drawing', 'System.Windows.Forms', 'System.Web.Extensions')
$code = [HwpAiSidebar.HwpDockerHost]::Run($Url, $StateFile, $ProfileDir, $Width, [bool]$AttachExisting)
exit $code
