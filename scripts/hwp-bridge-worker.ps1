param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CliArgs
)

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding  = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$cs = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace HwpAiSidebar
{
    public static class HwpBridgeWorker
    {
        [DllImport("ole32.dll")]
        private static extern int CreateBindCtx(uint reserved, out IBindCtx ppbc);

        [DllImport("ole32.dll")]
        private static extern int GetRunningObjectTable(int reserved, out IRunningObjectTable prot);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        private delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumChildWindows(IntPtr hWndParent, EnumChildProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool RedrawWindow(IntPtr hWnd, IntPtr lprcUpdate, IntPtr hrgnUpdate, uint flags);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        private const int SW_RESTORE = 9;
        private const uint WM_SETREDRAW = 0x000B;
        private const uint RDW_INVALIDATE = 0x0001;
        private const uint RDW_ERASE = 0x0004;
        private const uint RDW_ALLCHILDREN = 0x0080;
        private const uint RDW_UPDATENOW = 0x0100;
        private const uint RDW_FRAME = 0x0400;

        private sealed class RotHwp
        {
            public int Index;
            public string Moniker;
            public dynamic Hwp;
        }

        private static void ReleaseCom(object obj)
        {
            if (obj != null && Marshal.IsComObject(obj))
            {
                try { Marshal.ReleaseComObject(obj); } catch { }
            }
        }

        private static void ReleaseRotList(List<RotHwp> list)
        {
            if (list == null) return;
            foreach (var item in list)
            {
                if (item != null)
                {
                    ReleaseCom(item.Hwp);
                    item.Hwp = null;
                }
            }
        }

        private static JavaScriptSerializer NewJson()
        {
            return new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
        }

        public static string RunCommandJson(string cmd, Dictionary<string, string> opts)
        {
            var json = NewJson();
            try
            {
                string c = (cmd ?? "").Trim().ToLowerInvariant();
                var d = opts ?? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                switch (c)
                {
                    case "status":
                        return json.Serialize(CmdStatus());
                    case "snapshot":
                        return json.Serialize(CmdSnapshot(d));
                    case "apply":
                        return json.Serialize(CmdApply(d));
                    case "patch-text":
                        return json.Serialize(CmdPatchText(d));
                    case "mark":
                        return json.Serialize(CmdMark(d));
                    case "locate":
                        return json.Serialize(CmdLocate(d));
                    case "selection":
                        return json.Serialize(CmdSelection(d));
                    case "register-module":
                        return json.Serialize(CmdRegisterModule(d));
                    default:
                        return json.Serialize(new Dictionary<string, object>
                        {
                            { "ok", false },
                            { "error", "Unknown command: " + c }
                        });
                }
            }
            catch (Exception ex)
            {
                return json.Serialize(new Dictionary<string, object>
                {
                    { "ok", false },
                    { "error", ex.Message },
                    { "detail", ex.ToString() }
                });
            }
        }

        public static void RunStdioLoop()
        {
            var json = NewJson();
            Console.Out.WriteLine("{\"ready\":true}");
            Console.Out.Flush();

            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                line = line.Trim();
                if (line.Length == 0) continue;

                object reqId = null;
                try
                {
                    var req = json.Deserialize<Dictionary<string, object>>(line);
                    if (req != null && req.ContainsKey("id")) reqId = req["id"];
                    string cmd = req != null && req.ContainsKey("cmd") ? Convert.ToString(req["cmd"]) : "";
                    if (string.Equals(cmd, "exit", StringComparison.OrdinalIgnoreCase))
                    {
                        Console.Out.WriteLine(json.Serialize(new Dictionary<string, object> { { "id", reqId }, { "result", new Dictionary<string, object> { { "ok", true } } } }));
                        Console.Out.Flush();
                        break;
                    }

                    var opts = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    if (req != null && req.ContainsKey("opts") && req["opts"] is Dictionary<string, object>)
                    {
                        var rawOpts = (Dictionary<string, object>)req["opts"];
                        foreach (var kv in rawOpts)
                        {
                            if (kv.Value != null) opts[kv.Key] = Convert.ToString(kv.Value);
                        }
                    }

                    object resultObj = Dispatch(cmd, opts);
                    Console.Out.WriteLine(json.Serialize(new Dictionary<string, object>
                    {
                        { "id", reqId },
                        { "result", resultObj }
                    }));
                    Console.Out.Flush();
                }
                catch (Exception ex)
                {
                    Console.Out.WriteLine(json.Serialize(new Dictionary<string, object>
                    {
                        { "id", reqId },
                        { "result", new Dictionary<string, object>
                            {
                                { "ok", false },
                                { "error", ex.Message },
                                { "detail", ex.ToString() }
                            }
                        }
                    }));
                    Console.Out.Flush();
                }
            }
        }

        private static Dictionary<string, object> Dispatch(string cmd, Dictionary<string, string> opts)
        {
            string c = (cmd ?? "").Trim().ToLowerInvariant();
            // 앞 명령이 승인창 등으로 막혀 있던 동안 호출한 쪽이 이미 포기한 명령은 실행하지 않는다
            if (IsPastDeadline(opts))
            {
                return new Dictionary<string, object>
                {
                    { "ok", false },
                    { "code", "HWP_EXPIRED" },
                    { "error", "\uD55C\uAE00\uC774 \uB2E4\uB978 \uC791\uC5C5\uC73C\uB85C \uBA48\uCDB0 \uC788\uC5B4 \uC2DC\uAC04\uC774 \uC9C0\uB09C \uC694\uCCAD\uC744 \uC2E4\uD589\uD558\uC9C0 \uC54A\uC558\uC2B5\uB2C8\uB2E4." }
                };
            }
            switch (c)
            {
                case "status": return CmdStatus();
                case "doc-state": return CmdDocState(opts);
                case "open-file": return CmdOpenFile(opts);
                case "convert": return CmdConvert(opts);
                case "patch-file": return CmdPatchFile(opts);
                case "focus-file": return CmdFocusFile(opts);
                case "select-text": return CmdSelectText(opts);
                case "snapshot": return CmdSnapshot(opts);
                case "apply": return CmdApply(opts);
                case "patch-text": return CmdPatchText(opts);
                case "mark": return CmdMark(opts);
                case "locate": return CmdLocate(opts);
                case "selection": return CmdSelection(opts);
                case "register-module": return CmdRegisterModule(opts);
                default:
                    return new Dictionary<string, object>
                    {
                        { "ok", false },
                        { "error", "Unknown command: " + c }
                    };
            }
        }

        private static string Opt(Dictionary<string, string> opts, string key)
        {
            return opts.ContainsKey(key) ? (opts[key] ?? "").Trim() : "";
        }

        private static bool IsPastDeadline(Dictionary<string, string> opts)
        {
            long deadline;
            if (!long.TryParse(Opt(opts, "deadline-ms"), out deadline) || deadline <= 0) return false;
            long now = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
            return now > deadline;
        }

        private static bool IsHangulInstalled()
        {
            try
            {
                using (var key = Registry.ClassesRoot.OpenSubKey(@"HWPFrame.HwpObject\CLSID"))
                {
                    return key != null && key.GetValue(null) != null;
                }
            }
            catch
            {
                return false;
            }
        }

        private static string FindSecurityModule(out string modulePath)
        {
            modulePath = null;
            string[] preferred = new[]
            {
                "HwpAiSidebarFilePathCheck",
                "HwpxCoworkFilePathCheck",
                "FilePathCheckerModuleExample",
                "FilePathCheckerModule"
            };

            foreach (var view in new[] { RegistryView.Registry32, RegistryView.Registry64 })
            {
                try
                {
                    using (var baseKey = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, view))
                    using (var key = baseKey.OpenSubKey(@"Software\HNC\HwpAutomation\Modules"))
                    {
                        if (key == null) continue;
                        foreach (string name in preferred)
                        {
                            var val = key.GetValue(name) as string;
                            if (!string.IsNullOrWhiteSpace(val) && File.Exists(val))
                            {
                                modulePath = val;
                                return name;
                            }
                        }
                        foreach (string name in key.GetValueNames())
                        {
                            var val = key.GetValue(name) as string;
                            if (!string.IsNullOrWhiteSpace(val) && File.Exists(val))
                            {
                                modulePath = val;
                                return name;
                            }
                        }
                    }
                }
                catch { }
            }
            return null;
        }

        private static bool TryRegisterSecurityModule(dynamic hwp)
        {
            string modPath;
            string modName = FindSecurityModule(out modPath);
            if (string.IsNullOrEmpty(modName)) return false;
            try
            {
                return Convert.ToBoolean(hwp.RegisterModule("FilePathCheckDLL", modName));
            }
            catch
            {
                return false;
            }
        }

        // 우리가 창 없이 띄운 한글의 이름. 끝낸 뒤에도 목록에 몇 초 남고, 그동안 말을 걸면 멈추거나 오류가 난다
        private static readonly HashSet<string> hiddenMonikers = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        /// 창 번호. 읽지 못하면 0 (SafeHwnd 와 달리 다른 창의 번호로 대신하지 않는다)
        private static long OwnHwnd(dynamic hwp)
        {
            object wins = null, win = null;
            try
            {
                wins = hwp.XHwpWindows;
                win = ((dynamic)wins).Active_XHwpWindow;
                return Convert.ToInt64(((dynamic)win).WindowHandle);
            }
            catch { return 0; }
            finally { ReleaseCom(win); ReleaseCom(wins); }
        }

        private static List<RotHwp> EnumerateRunningHangul()
        {
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var result = new List<RotHwp>();
            IRunningObjectTable rot = null;
            IBindCtx bindCtx = null;
            IEnumMoniker enumMoniker = null;
            try
            {
                if (GetRunningObjectTable(0, out rot) != 0 || rot == null) return result;
                if (CreateBindCtx(0, out bindCtx) != 0 || bindCtx == null) return result;
                rot.EnumRunning(out enumMoniker);
                if (enumMoniker == null) return result;

                IMoniker[] monikers = new IMoniker[1];
                IntPtr fetched = IntPtr.Zero;
                int idx = 0;

                while (enumMoniker.Next(1, monikers, fetched) == 0)
                {
                    try
                    {
                        string displayName;
                        monikers[0].GetDisplayName(bindCtx, null, out displayName);
                        if (!string.IsNullOrEmpty(displayName) &&
                            displayName.StartsWith("!HwpObject", StringComparison.OrdinalIgnoreCase))
                        {
                            seen.Add(displayName);
                            if (hiddenMonikers.Contains(displayName)) continue;
                            object comObj;
                            rot.GetObject(monikers[0], out comObj);
                            if (comObj != null)
                            {
                                // 끝나는 중인 한글은 목록에 잠깐 남아 있다. 응답하지 않으면 뺀다
                                try { ReleaseCom(((dynamic)comObj).XHwpWindows); }
                                catch { ReleaseCom(comObj); continue; }
                                result.Add(new RotHwp
                                {
                                    Index = idx++,
                                    Moniker = displayName,
                                    Hwp = comObj
                                });
                            }
                        }
                    }
                    catch { }
                    finally
                    {
                        if (monikers[0] != null)
                        {
                            try { Marshal.ReleaseComObject(monikers[0]); } catch { }
                            monikers[0] = null;
                        }
                    }
                }
            }
            finally
            {
                if (enumMoniker != null) try { Marshal.ReleaseComObject(enumMoniker); } catch { }
                if (bindCtx != null) try { Marshal.ReleaseComObject(bindCtx); } catch { }
                if (rot != null) try { Marshal.ReleaseComObject(rot); } catch { }
            }
            hiddenMonikers.IntersectWith(seen);
            return result;
        }

        private static string SafeStr(Func<object> getter)
        {
            try
            {
                var v = getter();
                return v == null ? "" : Convert.ToString(v);
            }
            catch { return ""; }
        }

        private static bool SafeBool(Func<object> getter)
        {
            try
            {
                var v = getter();
                return v != null && Convert.ToBoolean(v);
            }
            catch { return false; }
        }

        private static int SafeInt(Func<object> getter)
        {
            try
            {
                var v = getter();
                return v == null ? 0 : Convert.ToInt32(v);
            }
            catch { return 0; }
        }

        private static long SafeHwnd(dynamic hwp)
        {
            object wins = null;
            object win = null;
            try
            {
                wins = hwp.XHwpWindows;
                if (wins != null)
                {
                    win = ((dynamic)wins).Active_XHwpWindow;
                    if (win != null) return Convert.ToInt64(((dynamic)win).WindowHandle);
                }
            }
            catch { }
            finally
            {
                ReleaseCom(win);
                ReleaseCom(wins);
            }
            try
            {
                var procs = Process.GetProcessesByName("Hwp");
                foreach (var p in procs)
                {
                    if (p.MainWindowHandle != IntPtr.Zero && IsWindowVisible(p.MainWindowHandle))
                        return p.MainWindowHandle.ToInt64();
                }
            }
            catch { }
            return 0;
        }

        private static bool TryGetSelectionRange(dynamic hwp, out int sList, out int sPara, out int sPos, out int eList, out int ePara, out int ePos, out int selMode)
        {
            sList = sPara = sPos = eList = ePara = ePos = 0;
            selMode = SafeInt(() => hwp.SelectionMode);
            bool hasSel = false;
            object sSet = null;
            object eSet = null;
            try
            {
                sSet = hwp.CreateSet("ListParaPos");
                eSet = hwp.CreateSet("ListParaPos");
                hasSel = Convert.ToBoolean(hwp.GetSelectedPosBySet(sSet, eSet));
                if (hasSel)
                {
                    sList = SafeInt(() => ((dynamic)sSet).Item("List"));
                    sPara = SafeInt(() => ((dynamic)sSet).Item("Para"));
                    sPos = SafeInt(() => ((dynamic)sSet).Item("Pos"));
                    eList = SafeInt(() => ((dynamic)eSet).Item("List"));
                    ePara = SafeInt(() => ((dynamic)eSet).Item("Para"));
                    ePos = SafeInt(() => ((dynamic)eSet).Item("Pos"));
                }
            }
            catch { }
            finally
            {
                ReleaseCom(sSet);
                ReleaseCom(eSet);
            }

            if (!hasSel && selMode > 0) hasSel = true;
            if (hasSel && selMode == 0 && sList == eList && sPara == ePara && sPos == ePos)
            {
                hasSel = false;
            }
            return hasSel;
        }

        private static Dictionary<string, object> DescribeInstance(RotHwp item)
        {
            dynamic hwp = item.Hwp;
            string docPath = "";
            string docFormat = "";
            string docId = "";
            bool isModified = false;

            object docs = null;
            object doc = null;
            try
            {
                docs = hwp.XHwpDocuments;
                if (docs != null)
                {
                    doc = ((dynamic)docs).Active_XHwpDocument;
                    if (doc != null)
                    {
                        docPath = SafeStr(() => ((dynamic)doc).FullName);
                        if (string.IsNullOrEmpty(docPath)) docPath = SafeStr(() => ((dynamic)doc).Path);
                        docFormat = SafeStr(() => ((dynamic)doc).Format);
                        docId = SafeStr(() => ((dynamic)doc).DocumentID);
                        isModified = SafeBool(() => ((dynamic)doc).Modified);
                    }
                }
            }
            catch { }
            finally
            {
                ReleaseCom(doc);
                ReleaseCom(docs);
            }

            if (string.IsNullOrEmpty(docPath)) docPath = SafeStr(() => hwp.Path);
            if (!isModified) isModified = SafeBool(() => hwp.IsModified);

            string docName = !string.IsNullOrEmpty(docPath) ? Path.GetFileName(docPath) : "\uC81C\uBAA9 \uC5C6\uC74C";
            long hwnd = SafeHwnd(hwp);
            string windowTitle = "";
            if (hwnd != 0)
            {
                var sb = new StringBuilder(512);
                GetWindowText(new IntPtr(hwnd), sb, sb.Capacity);
                windowTitle = sb.ToString();
            }

            int sList, sPara, sPos, eList, ePara, ePos, selMode;
            bool hasSelection = TryGetSelectionRange(hwp, out sList, out sPara, out sPos, out eList, out ePara, out ePos, out selMode);

            return new Dictionary<string, object>
            {
                { "index", item.Index },
                { "moniker", item.Moniker },
                { "version", SafeStr(() => hwp.Version) },
                { "hwnd", hwnd },
                { "windowTitle", windowTitle },
                { "docPath", docPath },
                { "docName", docName },
                { "format", docFormat },
                { "docId", docId },
                { "isModified", isModified },
                { "pageCount", SafeInt(() => hwp.PageCount) },
                { "hasSelection", hasSelection }
            };
        }

        // 한글 실행 파일 경로(COM 등록 정보). 확장자 연결은 다른 프로그램으로 바뀌어 있을 수 있어 쓰지 않는다
        private static string FindHangulExe()
        {
            try
            {
                Type t = Type.GetTypeFromProgID("HWPFrame.HwpObject");
                if (t == null) return "";
                foreach (var view in new[] { Microsoft.Win32.RegistryView.Registry32, Microsoft.Win32.RegistryView.Registry64 })
                {
                    using (var root = Microsoft.Win32.RegistryKey.OpenBaseKey(Microsoft.Win32.RegistryHive.ClassesRoot, view))
                    using (var key = root.OpenSubKey("CLSID\\" + t.GUID.ToString("B") + "\\LocalServer32"))
                    {
                        string cmd = key == null ? "" : Convert.ToString(key.GetValue(null)) ?? "";
                        int end = cmd.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
                        if (end < 0) continue;
                        string exe = cmd.Substring(0, end + 4).Trim().Trim('"');
                        if (File.Exists(exe)) return exe;
                    }
                }
            }
            catch { }
            return "";
        }

        private static Dictionary<string, object> CmdOpenFile(Dictionary<string, string> opts)
        {
            string file = Opt(opts, "path");
            string ext = (Path.GetExtension(file) ?? "").ToLowerInvariant();
            if ((ext != ".hwp" && ext != ".hwpx") || !Path.IsPathRooted(file) || !File.Exists(file))
                throw new InvalidOperationException("\uC5F4 \uD55C\uAE00 \uBB38\uC11C\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
            string exe = FindHangulExe();
            if (exe == "")
                throw new InvalidOperationException("\uD55C\uAE00 \uC2E4\uD589 \uD30C\uC77C\uC744 \uCC3E\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.");
            using (Process.Start(new ProcessStartInfo { FileName = exe, Arguments = "\"" + file + "\"", UseShellExecute = true })) { }
            return new Dictionary<string, object> { { "ok", true } };
        }

        // 한 창에 탭으로 열어 둔 문서까지 모두. 읽지 못한 문서가 있으면 빈 칸을 넣는다
        private static List<string> OpenDocPaths(dynamic hwp)
        {
            var paths = new List<string>();
            object docs = null;
            try
            {
                docs = hwp.XHwpDocuments;
                int count = Convert.ToInt32(((dynamic)docs).Count);
                for (int i = 0; i < count; i++)
                {
                    object doc = null;
                    try
                    {
                        doc = ((dynamic)docs).Item(i);
                        paths.Add(SafeStr(() => ((dynamic)doc).FullName));
                    }
                    catch { paths.Add(""); }
                    finally { ReleaseCom(doc); }
                }
            }
            catch { }
            finally { ReleaseCom(docs); }
            return paths;
        }

        private static Dictionary<string, object> CmdStatus()
        {
            string modPath;
            string modName = FindSecurityModule(out modPath);
            var running = EnumerateRunningHangul();
            var list = new List<Dictionary<string, object>>();
            try
            {
                foreach (var item in running)
                {
                    var info = DescribeInstance(item);
                    info["openPaths"] = OpenDocPaths(item.Hwp);
                    list.Add(info);
                }
            }
            finally
            {
                ReleaseRotList(running);
            }

            var procs = Process.GetProcessesByName("Hwp");
            var procWindows = new List<Dictionary<string, object>>();
            foreach (var p in procs)
            {
                if (p.MainWindowHandle == IntPtr.Zero) continue;
                var sb = new StringBuilder(512);
                GetWindowText(p.MainWindowHandle, sb, sb.Capacity);
                procWindows.Add(new Dictionary<string, object>
                {
                    { "pid", p.Id },
                    { "hwnd", p.MainWindowHandle.ToInt64() },
                    { "title", sb.ToString() }
                });
            }

            return new Dictionary<string, object>
            {
                { "ok", true },
                { "hangulInstalled", IsHangulInstalled() },
                { "securityModule", modName ?? "" },
                { "securityModulePath", modPath ?? "" },
                { "instances", list },
                { "processWindows", procWindows }
            };
        }

        private static RotHwp SelectInstance(Dictionary<string, string> opts, out List<RotHwp> allItems)
        {
            allItems = EnumerateRunningHangul();
            if (allItems.Count == 0)
                throw new InvalidOperationException("\uC2E4\uD589 \uC911\uC778 \uD55C\uCEF4\uC624\uD53C\uC2A4 \uD55C\uAE00 \uCC3D\uC744 \uCC3E\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4. \uD55C\uAE00\uC744 \uBA3C\uC800 \uC5F4\uACE0 \uAD8C\uD55C(\uC77C\uBC18/\uAD00\uB9AC\uC790)\uC774 \uAC19\uC740\uC9C0 \uD655\uC778\uD574 \uC8FC\uC138\uC694.");

            // 창 순번은 다른 한글 창이 열리고 닫히면 바뀌므로 창 핸들이 있으면 그것으로만 고른다
            long hwnd;
            if (long.TryParse(Opt(opts, "hwnd"), out hwnd) && hwnd != 0)
            {
                foreach (var it in allItems)
                {
                    if (SafeHwnd(it.Hwp) == hwnd) return it;
                }
                // 같은 문서를 새 창에서 다시 연 경우
                string expectedPath = Opt(opts, "expected-path");
                if (!string.IsNullOrEmpty(expectedPath))
                {
                    var same = new List<RotHwp>();
                    foreach (var it in allItems)
                    {
                        if (SamePath(Convert.ToString(DescribeInstance(it)["docPath"]), expectedPath)) same.Add(it);
                    }
                    if (same.Count == 1) return same[0];
                }
                throw new InvalidOperationException("\uBD88\uB7EC\uC628 \uBB38\uC11C\uC758 \uD55C\uAE00 \uCC3D\uC744 \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. \uBB38\uC11C\uB97C \uB2E4\uC2DC \uC5F4\uACE0 [\uB2E4\uC2DC \uBD88\uB7EC\uC624\uAE30]\uB97C \uB20C\uB7EC \uC8FC\uC138\uC694.");
            }

            int idx = 0;
            if (opts.ContainsKey("index")) int.TryParse(opts["index"], out idx);
            if (idx < 0 || idx >= allItems.Count)
                throw new InvalidOperationException("\uC120\uD0DD\uD55C \uD55C\uAE00 \uCC3D\uC774 \uB2EB\uD614\uAC70\uB098 \uC21C\uC11C\uAC00 \uBC14\uB00C\uC5C8\uC2B5\uB2C8\uB2E4. \uD55C\uAE00 \uCC3D\uC744 \uB2E4\uC2DC \uC120\uD0DD\uD574 \uC8FC\uC138\uC694.");
            return allItems[idx];
        }

        private static bool SamePath(string a, string b)
        {
            if (string.IsNullOrEmpty(a) || string.IsNullOrEmpty(b)) return false;
            try { return string.Equals(Path.GetFullPath(a), Path.GetFullPath(b), StringComparison.OrdinalIgnoreCase); }
            catch { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }
        }

        private static void VerifyDocumentIdentity(Dictionary<string, string> opts, Dictionary<string, object> info)
        {
            if (string.Equals(Opt(opts, "force"), "true", StringComparison.OrdinalIgnoreCase)) return;
            string docPath = Convert.ToString(info["docPath"]);
            string docName = Convert.ToString(info["docName"]);
            string docId = Convert.ToString(info["docId"]);
            string expectedPath = Opt(opts, "expected-path");
            string expectedName = Opt(opts, "expected-name");
            string expectedDocId = Opt(opts, "expected-doc-id");

            bool same = true;
            if (!string.IsNullOrEmpty(expectedPath)) same = SamePath(docPath, expectedPath);
            else
            {
                // 저장 전 문서는 이름이 모두 같으므로 한글이 매긴 문서 번호까지 확인한다
                if (!string.IsNullOrEmpty(expectedName)) same = string.Equals(docName, expectedName, StringComparison.OrdinalIgnoreCase);
                if (same && !string.IsNullOrEmpty(expectedDocId)) same = string.Equals(docId, expectedDocId, StringComparison.Ordinal);
            }
            if (same) return;
            if (string.IsNullOrEmpty(expectedName)) expectedName = Path.GetFileName(expectedPath);
            throw new InvalidOperationException(
                "\uD604\uC7AC \uC5F4\uB9B0 \uD55C\uAE00 \uBB38\uC11C(" + (string.IsNullOrEmpty(docName) ? "\uC81C\uBAA9 \uC5C6\uC74C" : docName) +
                ")\uAC00 \uBD88\uB7EC\uC628 \uAC80\uD1A0 \uBB38\uC11C(" + expectedName + ")\uC640 \uB2E4\uB985\uB2C8\uB2E4. \uC6D0\uB798 \uBB38\uC11C\uB97C \uD65C\uC131\uD654\uD55C \uB4A4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694."
            );
        }

        /// 본문 텍스트 지문. 읽지 못하면 빈 문자열(비교 생략)
        /// 본문을 글로 뽑는다. 변경 추적을 쓴 문서는 한글이 "선택한 파일 형식으로 저장할까요?"를 띄우고 멈추므로 그동안만 자동으로 답하게 한다.
        /// 글을 뽑기만 하므로 파일은 바뀌지 않는다
        private static object ExportText(dynamic hwp, string format, string option)
        {
            int mode = 0;
            bool quiet = false;
            try { mode = Convert.ToInt32(hwp.GetMessageBoxMode()); hwp.SetMessageBoxMode(0x00011011); quiet = true; } catch { }
            try { return hwp.GetTextFile(format, option); }
            finally { if (quiet) try { hwp.SetMessageBoxMode(mode == 0 ? 0xFFFFF : mode); } catch { } }
        }

        private static string ComputeTextHash(dynamic hwp)
        {
            try
            {
                var raw = ExportText(hwp, "TEXT", "");
                if (raw == null) return "";
                string text = Convert.ToString(raw);
                using (var sha = System.Security.Cryptography.SHA256.Create())
                {
                    return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(text))).Replace("-", "").ToLowerInvariant();
                }
            }
            catch { return ""; }
        }

        private static readonly HashSet<long> slowFormatHash = new HashSet<long>();
        private const long FormatHashMaxFileBytes = 8L * 1024 * 1024;

        /// 글자색·문단모양까지 포함한 본문 지문. 그림이 많은 문서는 오래 걸리므로 건너뛰고 빈 문자열을 돌려준다
        private static string ComputeFormatHash(dynamic hwp, string docPath)
        {
            long hwnd = SafeHwnd(hwp);
            if (slowFormatHash.Contains(hwnd)) return "";
            try
            {
                if (!string.IsNullOrEmpty(docPath) && File.Exists(docPath) && new FileInfo(docPath).Length > FormatHashMaxFileBytes) return "";
                var sw = Stopwatch.StartNew();
                var raw = ExportText(hwp, "HWPML2X", "");
                if (raw == null) return "";
                string xml = Convert.ToString(raw);
                // 커서 위치와 문서 요약(저장 시각 등)은 본문이 아니다
                xml = System.Text.RegularExpressions.Regex.Replace(xml, "<CARETPOS[^>]*>|<DOCSUMMARY>.*?</DOCSUMMARY>", "", System.Text.RegularExpressions.RegexOptions.Singleline);
                // 표·칸 높이는 한글이 화면에 그릴 때 다시 계산하므로 손대지 않아도 값이 바뀐다
                xml = System.Text.RegularExpressions.Regex.Replace(xml, "(<(?:SIZE|CELL)\\b[^>]*?) Height=\"\\d+\"", "$1");
                // 그림은 내보낼 때마다 다시 압축돼 손대지 않아도 크기와 내용이 달라진다
                xml = System.Text.RegularExpressions.Regex.Replace(xml, "<BINDATA\\b[^>]*>[^<]*", "<BINDATA>");
                // 사이드바가 칠한 형광펜은 사용자가 고친 서식이 아니다. 7795199 = src/highlights.mjs 의 #FFF176
                xml = System.Text.RegularExpressions.Regex.Replace(xml, "<MARKPENBEGIN Color=\"7795199\"/>(.*?)<MARKPENEND/>", "$1", System.Text.RegularExpressions.RegexOptions.Singleline);
                string hash;
                using (var sha = System.Security.Cryptography.SHA256.Create())
                {
                    hash = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(xml))).Replace("-", "").ToLowerInvariant();
                }
                if (sw.ElapsedMilliseconds > 1500) slowFormatHash.Add(hwnd);
                return hash;
            }
            catch { return ""; }
        }

        /// 읽기 전용·배포용 문서는 지우기가 무시돼 본문이 두 벌이 될 수 있으므로 시작 전에 막는다
        private static void EnsureEditable(dynamic hwp)
        {
            int mode;
            try { mode = Convert.ToInt32(hwp.EditMode); } catch { return; }
            if (mode == 0 || mode == 16)
                throw new InvalidOperationException("\uD55C\uAE00 \uBB38\uC11C\uAC00 \uC77D\uAE30 \uC804\uC6A9\uC73C\uB85C \uC5F4\uB824 \uC788\uC5B4 \uBC18\uC601\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. \uB2E4\uB978 \uCC3D\uC5D0\uC11C \uAC19\uC740 \uBB38\uC11C\uB97C \uC5F4\uC5B4 \uB450\uC5C8\uB2E4\uBA74 \uB2EB\uACE0, \uD3B8\uC9D1 \uAC00\uB2A5\uD55C \uC0C1\uD0DC\uB85C \uB2E4\uC2DC \uC5F4\uC5B4 \uC8FC\uC138\uC694.");
        }

        private static Dictionary<string, object> CmdDocState(Dictionary<string, string> opts)
        {
            List<RotHwp> allItems = null;
            try
            {
                var item = SelectInstance(opts, out allItems);
                var info = DescribeInstance(item);
                VerifyDocumentIdentity(opts, info);
                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "hwnd", info["hwnd"] },
                    { "isModified", info["isModified"] },
                    { "textHash", ComputeTextHash(item.Hwp) }
                };
            }
            finally
            {
                ReleaseRotList(allItems);
            }
        }

        /// 원본 백업. 저장하지 않은 수정이 있으면 디스크 파일과 별도로 지금 본문도 남긴다.
        /// requireLive: 본문 전체를 바꾸는 작업 — 현재 본문을 남기지 못하면 작업을 중단시킨다.
        private static string BackupDocument(dynamic hwp, Dictionary<string, object> info, string backupDir, bool skip, bool requireLive)
        {
            string docPath = Convert.ToString(info["docPath"]);
            string docName = Convert.ToString(info["docName"]);
            bool onDisk = !string.IsNullOrEmpty(docPath) && File.Exists(docPath);
            bool needLive = !onDisk || Convert.ToBoolean(info["isModified"]);
            string stem = Path.GetFileNameWithoutExtension(string.IsNullOrEmpty(docName) ? "document" : docName);
            string stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss_fff");
            string backupPath = "";

            if (!skip && onDisk)
            {
                backupPath = Path.Combine(backupDir, stem + "_backup_" + stamp + Path.GetExtension(docPath));
                File.Copy(docPath, backupPath, true);
            }
            if (needLive && (requireLive || !skip))
            {
                string livePath = Path.Combine(backupDir, stem + "_backup_" + stamp + "_\uD3B8\uC9D1\uC911.hwpx");
                try
                {
                    SaveBlockAsHwpx(hwp, livePath);
                    backupPath = livePath;
                }
                catch (Exception ex)
                {
                    if (requireLive)
                        throw new InvalidOperationException("\uC800\uC7A5\uD558\uC9C0 \uC54A\uC740 \uD604\uC7AC \uBCF8\uBB38\uC744 \uBC31\uC5C5\uD558\uC9C0 \uBABB\uD574 \uBC18\uC601\uC744 \uC911\uB2E8\uD588\uC2B5\uB2C8\uB2E4. \uD55C\uAE00\uC5D0\uC11C \uBB38\uC11C\uB97C \uC800\uC7A5\uD55C \uB4A4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694. (" + ex.Message + ")");
                }
            }
            return backupPath;
        }

        /// 창을 띄우지 않은 별도 한글을 켜서 일을 시키고 끈다. 사용자가 연 창은 건드리지 않는다
        private static void WithHiddenHangul(Action<object> work)
        {
            Type t = Type.GetTypeFromProgID("HWPFrame.HwpObject");
            if (t == null) throw new InvalidOperationException("HWPFrame.HwpObject\uAC00 \uB4F1\uB85D\uB418\uC5B4 \uC788\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.");
            dynamic bg = Activator.CreateInstance(t);
            try
            {
                TryRegisterSecurityModule(bg);
                try { bg.XHwpWindows.Item(0).Visible = false; } catch { }
                try { bg.SetMessageBoxMode(0x00011011); } catch { }
                work((object)bg);
            }
            finally
            {
                long own = OwnHwnd(bg);
                var running = EnumerateRunningHangul();
                foreach (var item in running) if (own != 0 && OwnHwnd(item.Hwp) == own) hiddenMonikers.Add(item.Moniker);
                ReleaseRotList(running);
                try { bg.Clear(1); } catch { }
                try { bg.Quit(); } catch { }
                ReleaseCom(bg);
            }
        }

        private static void HiddenOpen(dynamic bg, string path)
        {
            if (!Convert.ToBoolean(bg.Open(path, "HWP", "forceopen:true;versionwarning:false")))
                throw new InvalidOperationException("\uBC31\uADF8\uB77C\uC6B4\uB4DC \uD55C\uAE00\uC774 .hwp \uBB38\uC11C\uB97C \uC5F4\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.");
        }

        private static void HiddenSaveAs(dynamic bg, string path, string format)
        {
            if (!Convert.ToBoolean(bg.SaveAs(path, format, "")) || !File.Exists(path))
                throw new InvalidOperationException("\uBC31\uADF8\uB77C\uC6B4\uB4DC \uD55C\uAE00\uC5D0\uC11C " + format + " \uC800\uC7A5\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4.");
        }

        private static void ConvertHwpToHwpxHidden(string srcHwpPath, string outHwpxPath)
        {
            WithHiddenHangul(bg =>
            {
                HiddenOpen(bg, srcHwpPath);
                HiddenSaveAs(bg, outHwpxPath, "HWPX");
            });
        }

        private static Dictionary<string, object> CmdConvert(Dictionary<string, string> opts)
        {
            ConvertHwpToHwpxHidden(Path.GetFullPath(Opt(opts, "path")), Path.GetFullPath(Opt(opts, "out")));
            return new Dictionary<string, object> { { "ok", true } };
        }

        /// HWP 사본(in)의 글을 고쳐 HWP(out)로 저장하고, 저장한 파일을 다시 열어 확인용 HWPX(check)도 만든다. 하나라도 못 고치면 저장하지 않는다
        private static Dictionary<string, object> CmdPatchFile(Dictionary<string, string> opts)
        {
            string outPath = Path.GetFullPath(Opt(opts, "out"));
            var list = NewJson().Deserialize<object[]>(opts["patches"]);
            bool missed = false;
            WithHiddenHangul(obj =>
            {
                dynamic bg = obj;
                HiddenOpen(bg, Path.GetFullPath(Opt(opts, "in")));
                EnsureEditable(bg);
                Dictionary<string, List<int[]>> index = null;
                foreach (object raw in list)
                {
                    var entry = raw as Dictionary<string, object>;
                    string find = GetObjStr(entry, "find"), replace = GetObjStr(entry, "replace");
                    if (find.Length == 0 || !SelectEntry(bg, entry, find, replace, opts, ref index)) { missed = true; return; }
                    ReplaceSelectedText(bg, find, replace);
                }
                HiddenSaveAs(bg, outPath, "HWP");
                bg.Clear(1);
                HiddenOpen(bg, outPath);
                HiddenSaveAs(bg, Path.GetFullPath(Opt(opts, "check")), "HWPX");
            });
            return new Dictionary<string, object> { { "ok", true }, { "found", !missed } };
        }

        /// 이 파일이 열려 있는 한글 창을 찾아 그 탭을 앞에 둔다. 열려 있지 않으면 found=false
        private static Dictionary<string, object> CmdFocusFile(Dictionary<string, string> opts)
        {
            string path = Opt(opts, "path");
            var items = EnumerateRunningHangul();
            try
            {
                foreach (var item in items)
                {
                    object docs = null;
                    try
                    {
                        docs = item.Hwp.XHwpDocuments;
                        int count = Convert.ToInt32(((dynamic)docs).Count);
                        for (int i = 0; i < count; i++)
                        {
                            object doc = null;
                            try
                            {
                                doc = ((dynamic)docs).Item(i);
                                if (!SamePath(SafeStr(() => ((dynamic)doc).FullName), path)) continue;
                                if (!SamePath(Convert.ToString(DescribeInstance(item)["docPath"]), path)) ((dynamic)doc).SetActive_XHwpDocument();
                                var info = DescribeInstance(item);
                                if (SamePath(Convert.ToString(info["docPath"]), path))
                                    return new Dictionary<string, object> { { "ok", true }, { "found", true }, { "instance", info } };
                            }
                            catch { }
                            finally { ReleaseCom(doc); }
                        }
                    }
                    catch { }
                    finally { ReleaseCom(docs); }
                }
                return new Dictionary<string, object> { { "ok", true }, { "found", false } };
            }
            finally { ReleaseRotList(items); }
        }

        /// 문단 자리로 정한 글을 한글 창에서 선택해 보여 준다. 글은 바꾸지 않는다
        private static Dictionary<string, object> CmdSelectText(Dictionary<string, string> opts)
        {
            var entry = NewJson().Deserialize<Dictionary<string, object>>(opts["entry"]);
            string find = GetObjStr(entry, "find");
            List<RotHwp> items = null;
            try
            {
                var item = SelectInstance(opts, out items);
                dynamic hwp = item.Hwp;
                VerifyDocumentIdentity(opts, DescribeInstance(item));
                int oL, oP, oPos;
                GetCaretPos(hwp, out oL, out oP, out oPos);
                IntPtr top = new IntPtr(SafeHwnd(hwp));
                var frozen = FreezeChildRedraw(top);
                bool found = false;
                int sL = 0, sP = 0, sPos = 0, eL = 0, eP = 0, ePos = 0, mode = 0;
                try
                {
                    Dictionary<string, List<int[]>> index = null;
                    found = SelectEntry(hwp, entry, find, "", opts, ref index)
                        && TryGetSelectionRange(hwp, out sL, out sP, out sPos, out eL, out eP, out ePos, out mode);
                }
                finally
                {
                    if (frozen != null)
                        foreach (IntPtr child in frozen) { try { SendMessage(child, WM_SETREDRAW, new IntPtr(1), IntPtr.Zero); } catch { } }
                    // 화면 잠금을 푼 뒤 한 번 더 선택해야 그 자리로 화면이 옮겨진다
                    if (found) SelectRange(hwp, sL, sP, sPos, ePos);
                    else
                    {
                        try { hwp.Run("Cancel"); } catch { }
                        GoTo(hwp, oL, oP, oPos);
                    }
                    try { RedrawWindow(top, IntPtr.Zero, IntPtr.Zero, RDW_INVALIDATE | RDW_ERASE | RDW_FRAME | RDW_ALLCHILDREN | RDW_UPDATENOW); } catch { }
                }
                if (IsIconic(top)) ShowWindow(top, SW_RESTORE);
                SetForegroundWindow(top);
                return new Dictionary<string, object> { { "ok", true }, { "found", found } };
            }
            finally { ReleaseRotList(items); }
        }

        private static void SaveBlockAsHwpx(dynamic hwp, string outHwpxPath)
        {
            object savedPos = null;
            try { savedPos = hwp.GetPosBySet(); } catch { }

            // 커서가 표 칸 안에 있으면 SelectAll 이 그 칸만 선택하므로 본문 처음으로 나간 뒤 선택한다
            try { hwp.Run("Cancel"); } catch { }
            GoTo(hwp, 0, 0, 0);
            hwp.Run("SelectAll");
            int sL, sP, sPos, eL, eP, ePos, selMode;
            if (TryGetSelectionRange(hwp, out sL, out sP, out sPos, out eL, out eP, out ePos, out selMode)
                && (sL != 0 || sP != 0 || eL != 0))
                throw new InvalidOperationException("\uD55C\uAE00 \uBCF8\uBB38 \uC804\uCCB4\uB97C \uC120\uD0DD\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4. \uD55C\uAE00\uC5D0\uC11C \uBCF8\uBB38\uC744 \uD55C \uBC88 \uD074\uB9AD\uD55C \uB4A4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694.");
            try
            {
                dynamic act = hwp.HAction;
                dynamic pset = hwp.HParameterSet.HFileOpenSave;
                act.GetDefault("FileSaveBlock_S", pset.HSet);
                pset.filename = outHwpxPath;
                pset.Format = "HWPX";
                pset.Attributes = 1;
                act.Execute("FileSaveBlock_S", pset.HSet);
            }
            finally
            {
                try { hwp.Run("Cancel"); } catch { }
                if (savedPos != null)
                {
                    try { hwp.SetPosBySet(savedPos); } catch { }
                    ReleaseCom(savedPos);
                }
            }

            if (!File.Exists(outHwpxPath))
                throw new InvalidOperationException("\uBE14\uB85D HWPX \uB0B4\uBCF4\uB0B4\uAE30\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4. \uBCF4\uC548 \uC2B9\uC778\uCC3D\uC774 \uC5F4\uB824 \uC788\uB2E4\uBA74 \uD5C8\uC6A9 \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694.");
        }

        private static Dictionary<string, object> CmdSnapshot(Dictionary<string, string> opts)
        {
            if (!opts.ContainsKey("out") || string.IsNullOrWhiteSpace(opts["out"]))
                throw new ArgumentException("--out <hwpxPath> \uC635\uC158\uC774 \uD544\uC694\uD569\uB2C8\uB2E4.");

            string outPath = Path.GetFullPath(opts["out"]);
            Directory.CreateDirectory(Path.GetDirectoryName(outPath));
            if (File.Exists(outPath)) File.Delete(outPath);

            bool saveFirst = opts.ContainsKey("save-first") && string.Equals(opts["save-first"], "true", StringComparison.OrdinalIgnoreCase);

            List<RotHwp> allItems = null;
            try
            {
                var item = SelectInstance(opts, out allItems);
                dynamic hwp = item.Hwp;
                bool secOk = TryRegisterSecurityModule(hwp);

                var info = DescribeInstance(item);
                string docPath = Convert.ToString(info["docPath"]);
                string docName = Convert.ToString(info["docName"]);
                bool isModified = Convert.ToBoolean(info["isModified"]);
                string ext = !string.IsNullOrEmpty(docPath) ? Path.GetExtension(docPath).ToLowerInvariant() : "";

                string method = "";

                if (saveFirst && !string.IsNullOrEmpty(docPath) && isModified)
                {
                    try
                    {
                        hwp.Save();
                        isModified = false;
                    }
                    catch { }
                }

                if (!string.IsNullOrEmpty(docPath) && File.Exists(docPath) && !isModified && ext == ".hwpx")
                {
                    File.Copy(docPath, outPath, true);
                    method = "direct-copy-hwpx";
                }
                else if (!string.IsNullOrEmpty(docPath) && File.Exists(docPath) && !isModified && ext == ".hwp")
                {
                    string tmpHwp = Path.Combine(Path.GetDirectoryName(outPath), "_src_" + Guid.NewGuid().ToString("N") + ".hwp");
                    File.Copy(docPath, tmpHwp, true);
                    try
                    {
                        ConvertHwpToHwpxHidden(tmpHwp, outPath);
                    }
                    finally
                    {
                        try { File.Delete(tmpHwp); } catch { }
                    }
                    method = "hidden-hwp-to-hwpx";
                }
                else
                {
                    SaveBlockAsHwpx(hwp, outPath);
                    method = "block-export-hwpx";
                }

                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "outPath", outPath },
                    { "sourcePath", docPath },
                    { "sourceName", docName },
                    { "sourceExt", ext },
                    { "wasModified", isModified },
                    { "textHash", ComputeTextHash(hwp) },
                    { "formatHash", ComputeFormatHash(hwp, docPath) },
                    { "method", method },
                    { "securityModuleRegistered", secOk },
                    { "instance", info }
                };
            }
            finally
            {
                ReleaseRotList(allItems);
            }
        }

        private static Dictionary<string, object> CmdApply(Dictionary<string, string> opts)
        {
            if (!opts.ContainsKey("in") || string.IsNullOrWhiteSpace(opts["in"]))
                throw new ArgumentException("--in <hwpxPath> \uC635\uC158\uC774 \uD544\uC694\uD569\uB2C8\uB2E4.");

            string inPath = Path.GetFullPath(opts["in"]);
            if (!File.Exists(inPath))
                throw new FileNotFoundException("\uC801\uC6A9\uD560 HWPX \uD30C\uC77C\uC744 \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.", inPath);

            string mode = opts.ContainsKey("mode") ? opts["mode"].ToLowerInvariant() : "replace";
            string backupDir = opts.ContainsKey("backup-dir")
                ? Path.GetFullPath(opts["backup-dir"])
                : Path.Combine(Path.GetDirectoryName(inPath), "backups");
            Directory.CreateDirectory(backupDir);

            List<RotHwp> allItems = null;
            try
            {
                var item = SelectInstance(opts, out allItems);
                dynamic hwp = item.Hwp;
                TryRegisterSecurityModule(hwp);

                var info = DescribeInstance(item);
                string docPath = Convert.ToString(info["docPath"]);
                string docName = Convert.ToString(info["docName"]);

                VerifyDocumentIdentity(opts, info);
                EnsureEditable(hwp);

                // 본문 전체를 바꾸는 방식이므로, 불러온 뒤 사용자가 직접 고친 내용이 있으면 덮어쓰지 않는다
                string expectedHash = Opt(opts, "expected-text-hash");
                string currentHash = string.IsNullOrEmpty(expectedHash) ? "" : ComputeTextHash(hwp);
                string expectedFormat = Opt(opts, "expected-format-hash");
                string currentFormat = string.IsNullOrEmpty(expectedFormat) ? "" : ComputeFormatHash(hwp, docPath);
                if (!string.IsNullOrEmpty(expectedFormat) && string.IsNullOrEmpty(currentFormat))
                {
                    return new Dictionary<string, object> { { "ok", false }, { "code", "HWP_CONFIRM" }, { "error", "\uC11C\uC2DD \uBCC0\uACBD \uC5EC\uBD80\uB97C \uD655\uC778\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4." } };
                }
                bool textChanged = !string.IsNullOrEmpty(currentHash) && currentHash != expectedHash;
                bool dirtied = Opt(opts, "expected-clean") == "true" && Convert.ToBoolean(info["isModified"]);
                if (textChanged || dirtied || currentFormat != expectedFormat)
                {
                    return new Dictionary<string, object>
                    {
                        { "ok", false },
                        { "code", "HWP_EDITED" },
                        { "error", "\uBD88\uB7EC\uC628 \uB4A4 \uD55C\uAE00\uC5D0\uC11C \uC9C1\uC811 \uC218\uC815\uD55C \uB0B4\uC6A9\uC774 \uC788\uC5B4, \uB36E\uC5B4\uC4F0\uC9C0 \uC54A\uB3C4\uB85D \uBC18\uC601\uC744 \uC911\uB2E8\uD588\uC2B5\uB2C8\uB2E4. [\uB2E4\uC2DC \uBD88\uB7EC\uC624\uAE30] \uD6C4 \uBC18\uC601\uD574 \uC8FC\uC138\uC694." }
                    };
                }

                string stem = Path.GetFileNameWithoutExtension(string.IsNullOrEmpty(docName) ? "document" : docName);
                string stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss");
                bool skipBackup = string.Equals(Opt(opts, "skip-backup"), "true", StringComparison.OrdinalIgnoreCase);
                string backupPath = BackupDocument(hwp, info, backupDir, skipBackup, true);

                string appliedPath = docPath;

                if (mode == "reload")
                {
                    string ext = !string.IsNullOrEmpty(docPath) ? Path.GetExtension(docPath).ToLowerInvariant() : "";
                    if (!string.IsNullOrEmpty(docPath) && ext == ".hwpx")
                    {
                        // 문서를 닫기 전에 같은 폴더에 먼저 써서 용량·권한 문제를 확인한다
                        string staged = docPath + ".ai-sidebar.tmp";
                        File.Copy(inPath, staged, true);
                        bool reopened = false;
                        try
                        {
                            hwp.Clear(1);
                            try
                            {
                                File.Copy(staged, docPath, true);
                            }
                            catch
                            {
                                try { hwp.Open(docPath, "HWPX", "forceopen:true;versionwarning:false"); } catch { }
                                throw;
                            }
                            reopened = Convert.ToBoolean(hwp.Open(docPath, "HWPX", "forceopen:true;versionwarning:false"));
                        }
                        finally
                        {
                            try { File.Delete(staged); } catch { }
                        }
                        if (!reopened)
                            throw new InvalidOperationException("\uC218\uC815\uBCF8 \uD30C\uC77C\uC744 \uD55C\uAE00\uC5D0\uC11C \uB2E4\uC2DC \uC5F4\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4. \uBC31\uC5C5 \uD30C\uC77C: " + backupPath);
                        appliedPath = docPath;
                    }
                    else
                    {
                        string targetDir = !string.IsNullOrEmpty(docPath) ? Path.GetDirectoryName(docPath) : Path.GetDirectoryName(inPath);
                        string targetPath = Path.Combine(targetDir, stem + "_AI\uBC18\uC601_" + stamp + ".hwpx");
                        File.Copy(inPath, targetPath, true);
                        bool openedNew = Convert.ToBoolean(hwp.Open(targetPath, "HWPX", "forceopen:true;versionwarning:false"));
                        if (!openedNew)
                            throw new InvalidOperationException("\uC218\uC815\uBCF8 \uD30C\uC77C\uC744 \uD55C\uAE00\uC5D0\uC11C \uC5F4\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4: " + targetPath);
                        appliedPath = targetPath;
                    }
                }
                else
                {
                    try { hwp.Run("Cancel"); } catch { }
                    if (!GoTo(hwp, 0, 0, 0))
                        throw new InvalidOperationException("\uD55C\uAE00 \uBCF8\uBB38 \uC804\uCCB4\uB97C \uC120\uD0DD\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4. \uD55C\uAE00\uC5D0\uC11C \uBCF8\uBB38\uC744 \uD55C \uBC88 \uD074\uB9AD\uD55C \uB4A4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694.");
                    hwp.Run("SelectAll");
                    hwp.Run("Delete");
                    if (HasSelection(hwp))
                    {
                        try { hwp.Run("Cancel"); } catch { }
                        throw new InvalidOperationException("\uD55C\uAE00\uC5D0\uC11C \uAE30\uC874 \uBCF8\uBB38\uC744 \uC9C0\uC6B8 \uC218 \uC5C6\uC5B4 \uBC18\uC601\uC744 \uC911\uB2E8\uD588\uC2B5\uB2C8\uB2E4. \uBB38\uC11C\uAC00 \uD3B8\uC9D1 \uAC00\uB2A5\uD55C \uC0C1\uD0DC\uC778\uC9C0 \uD655\uC778\uD574 \uC8FC\uC138\uC694.");
                    }
                    dynamic act = hwp.HAction;
                    dynamic pset = hwp.HParameterSet.HInsertFile;
                    act.GetDefault("InsertFile", pset.HSet);
                    pset.filename = inPath;
                    // 1 이면 비워 둔 기존 구역 뒤에 새 구역으로 붙어 맨 앞에 빈 쪽이 생긴다. 0 이어도 삽입본의 구역 구성은 그대로 들어온다
                    pset.KeepSection = 0;
                    try { pset.KeepCharshape = 1; } catch { }
                    try { pset.KeepParashape = 1; } catch { }
                    try { pset.KeepStyle = 1; } catch { }
                    bool inserted = false;
                    try
                    {
                        inserted = Convert.ToBoolean(act.Execute("InsertFile", pset.HSet));
                    }
                    catch
                    {
                        inserted = false;
                    }
                    if (!inserted)
                    {
                        try { hwp.Run("Undo"); } catch { }
                        throw new InvalidOperationException(
                            "\uD55C\uAE00 \uBB38\uC11C\uC5D0 \uC218\uC815\uBCF8\uC744 \uC0BD\uC785\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4(\uBCF4\uC548 \uC2B9\uC778 \uAC70\uBD80 \uB610\uB294 \uD30C\uC77C \uC624\uB958). \uAE30\uC874 \uBCF8\uBB38\uC744 \uB418\uB3CC\uB838\uC2B5\uB2C8\uB2E4."
                        );
                    }
                }

                // 반영 직후 수정한 위치로 바로 이동해 하이라이트 표시
                bool located = false;
                string locateText = opts.ContainsKey("locate-text") ? (opts["locate-text"] ?? "").Trim() : "";
                string locateContext = opts.ContainsKey("locate-context") ? (opts["locate-context"] ?? "").Trim() : "";
                string locateAnchor = opts.ContainsKey("locate-anchor") ? (opts["locate-anchor"] ?? "").Trim() : "";
                string locateHop1 = opts.ContainsKey("locate-hop1") ? (opts["locate-hop1"] ?? "").Trim() : "";
                string locateHop2 = opts.ContainsKey("locate-hop2") ? (opts["locate-hop2"] ?? "").Trim() : "";
                bool locateExactCell = opts.ContainsKey("locate-exact-cell") && string.Equals(opts["locate-exact-cell"], "true", StringComparison.OrdinalIgnoreCase);
                int locateOcc = 1;
                int locateCtxOcc = 1;
                int locateInCtxOcc = 1;
                int locateAnchorOcc = 1;
                int locateHop1Occ = 1;
                int locateHop2Occ = 1;
                int locateHop2DocOcc = 1;
                int locateAfterHopsOcc = 1;
                int locateAfterHop1Occ = 1;
                if (opts.ContainsKey("locate-occurrence")) int.TryParse(opts["locate-occurrence"], out locateOcc);
                if (opts.ContainsKey("locate-context-occurrence")) int.TryParse(opts["locate-context-occurrence"], out locateCtxOcc);
                if (opts.ContainsKey("locate-in-context-occurrence")) int.TryParse(opts["locate-in-context-occurrence"], out locateInCtxOcc);
                if (opts.ContainsKey("locate-anchor-occurrence")) int.TryParse(opts["locate-anchor-occurrence"], out locateAnchorOcc);
                if (opts.ContainsKey("locate-hop1-occurrence")) int.TryParse(opts["locate-hop1-occurrence"], out locateHop1Occ);
                if (opts.ContainsKey("locate-hop2-occurrence")) int.TryParse(opts["locate-hop2-occurrence"], out locateHop2Occ);
                if (opts.ContainsKey("locate-hop2-doc-occurrence")) int.TryParse(opts["locate-hop2-doc-occurrence"], out locateHop2DocOcc);
                if (opts.ContainsKey("locate-after-hops-occurrence")) int.TryParse(opts["locate-after-hops-occurrence"], out locateAfterHopsOcc);
                if (opts.ContainsKey("locate-after-hop1-occurrence")) int.TryParse(opts["locate-after-hop1-occurrence"], out locateAfterHop1Occ);

                if (!string.IsNullOrEmpty(locateText) || !string.IsNullOrEmpty(locateContext) || !string.IsNullOrEmpty(locateAnchor) || !string.IsNullOrEmpty(locateHop1) || !string.IsNullOrEmpty(locateHop2))
                {
                    string matchedNeedle;
                    located = LocateInHwp(
                        hwp, locateText, locateContext, locateAnchor,
                        locateOcc, locateCtxOcc, locateInCtxOcc, locateAnchorOcc,
                        locateHop1, locateHop1Occ, locateHop2, locateHop2Occ, locateHop2DocOcc,
                        locateAfterHopsOcc, locateAfterHop1Occ, locateExactCell,
                        true, out matchedNeedle
                    );
                }
                else if (mode != "reload")
                {
                    try { hwp.Run("MoveDocBegin"); } catch { }
                }

                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "mode", mode },
                    { "backupPath", backupPath },
                    { "appliedPath", appliedPath },
                    { "hwnd", SafeHwnd(hwp) },
                    { "textHash", ComputeTextHash(hwp) },
                    { "formatHash", ComputeFormatHash(hwp, appliedPath) },
                    { "located", located }
                };
            }
            finally
            {
                ReleaseRotList(allItems);
            }
        }

        private static List<string> BuildLocateCandidates(string rawNeedle)
        {
            var list = new List<string>();
            var seen = new HashSet<string>(StringComparer.Ordinal);
            Action<string> add = (s) =>
            {
                if (string.IsNullOrWhiteSpace(s)) return;
                string v = s.Trim();
                if (v.Length > 80) v = v.Substring(0, 80);
                if (v.Length > 0 && seen.Add(v)) list.Add(v);
            };

            string needle = (rawNeedle ?? "").Trim();
            add(needle);

            // Replace special HWP spaces (fwSpace U+2007, nbSpace U+00A0, ideographic space U+3000, etc.) with ASCII space
            char[] specialSpaces = new char[]
            {
                '\u00A0', '\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005',
                '\u2006', '\u2007', '\u2008', '\u2009', '\u200A', '\u200B', '\u202F',
                '\u205F', '\u3000', '\t'
            };

            var sbNorm = new StringBuilder(needle.Length);
            bool hasSpecial = false;
            foreach (char ch in needle)
            {
                if (Array.IndexOf(specialSpaces, ch) >= 0)
                {
                    sbNorm.Append(' ');
                    hasSpecial = true;
                }
                else
                {
                    sbNorm.Append(ch);
                }
            }
            string norm = sbNorm.ToString();
            if (hasSpecial) add(norm);

            // Split around special HWP spaces (e.g. fwSpace/nbSpace/tab) and try longest clean chunks first
            if (hasSpecial)
            {
                var parts = new List<string>(needle.Split(specialSpaces, StringSplitOptions.RemoveEmptyEntries));
                parts.Sort((a, b) => b.Trim().Length.CompareTo(a.Trim().Length));
                foreach (string part in parts)
                {
                    string p = part.Trim();
                    if (p.Length >= 4) add(p);
                }
            }

            // Split around punctuation where inline HWP controls (e.g. equation objects like ㏈/[mu]㎩, footnotes) frequently sit
            char[] controlSplits = new char[] { '/', '(', ')', '[', ']' };
            if (norm.IndexOfAny(controlSplits) >= 0)
            {
                var segs = new List<string>(norm.Split(controlSplits, StringSplitOptions.RemoveEmptyEntries));
                segs.Sort((a, b) => b.Trim().Length.CompareTo(a.Trim().Length));
                foreach (string seg in segs)
                {
                    string s = seg.Trim();
                    if (s.Length >= 3) add(s);
                }
            }

            // Fallback shorter prefixes/segments in case inline controls (memo anchor, equation, line break, etc.) split the sentence
            if (norm.Length > 24) add(norm.Substring(0, 24));
            if (norm.Length > 12) add(norm.Substring(0, 12));
            if (norm.Length >= 10)
            {
                // If an inline control sits near the start (index 0..3), try a middle and tail slice as well
                int midStart = norm.Length / 3;
                int midLen = Math.Min(16, norm.Length - midStart);
                if (midLen >= 4) add(norm.Substring(midStart, midLen));
                int tailLen = Math.Min(12, norm.Length);
                if (tailLen >= 4) add(norm.Substring(norm.Length - tailLen, tailLen));
            }
            if (norm.Length >= 4 && norm.Length <= 12)
            {
                // Short expressions split by an inline control (e.g. "㏈/[mu]㎩2s")
                int half = norm.Length / 2;
                if (half >= 2)
                {
                    add(norm.Substring(norm.Length - half));
                    add(norm.Substring(0, half));
                }
            }

            return list;
        }

        private static bool ExecRepeatFind(dynamic hwp, string searchText, int direction, bool matchCase = false)
        {
            if (string.IsNullOrEmpty(searchText)) return false;
            // GetDefault 로 시작하면 사용자가 한글 찾기 창에서 쓴 글자 모양·문단 모양·스타일 조건이 따라와
            // 그 서식이 아닌 글은 모두 못 찾는다. 빈 조건에서 시작하면 그 서식 조건은 쓰지도, 지우지도 않는다
            object action = null, set = null;
            try
            {
                action = hwp.CreateAction("RepeatFind");
                set = ((dynamic)action).CreateSet();
                dynamic pset = set;
                pset.SetItem("FindString", searchText);
                pset.SetItem("Direction", direction);
                pset.SetItem("IgnoreMessage", 1);
                pset.SetItem("MatchCase", matchCase ? 1 : 0);
                pset.SetItem("FindType", 1);
                foreach (string off in new[] { "WholeWordOnly", "SeveralWords", "FindRegExp", "AutoSpell", "UseWildCards", "AllWordForms", "FindJaso", "HanjaFromHangul", "IgnoreFindString" })
                {
                    try { pset.SetItem(off, 0); } catch { }
                }
                return Convert.ToBoolean(((dynamic)action).Execute(pset));
            }
            catch
            {
                return false;
            }
            finally
            {
                ReleaseCom(set);
                ReleaseCom(action);
            }
        }

        private static string NormalizeCellText(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var sb = new StringBuilder(s.Length);
            bool prevSpace = false;
            foreach (char ch in s)
            {
                if (char.IsWhiteSpace(ch) || ch == '\u00A0' || (ch >= '\u2000' && ch <= '\u200B') || ch == '\u202F' || ch == '\u205F' || ch == '\u3000')
                {
                    if (!prevSpace)
                    {
                        sb.Append(' ');
                        prevSpace = true;
                    }
                }
                else
                {
                    sb.Append(ch);
                    prevSpace = false;
                }
            }
            return sb.ToString().Trim();
        }

        private static string GetParagraphTextAt(dynamic hwp, int list, int para)
        {
            try
            {
                hwp.Run("Cancel");
                hwp.SetPos(list, para, 0);
                hwp.Run("MoveSelParaEnd");
                var raw = ExportText(hwp, "TEXT", "saveblock");
                return raw == null ? "" : DecodeEntities(Convert.ToString(raw));
            }
            catch
            {
                return "";
            }
        }

        private static bool strictFindRetried;

        private static bool HasSelection(dynamic hwp)
        {
            int a, b, c, d, e, f, m;
            return TryGetSelectionRange(hwp, out a, out b, out c, out d, out e, out f, out m);
        }

        private static void GetCaretPos(dynamic hwp, out int list, out int para, out int pos)
        {
            list = para = pos = 0;
            object set = null;
            try
            {
                set = hwp.GetPosBySet();
                list = Convert.ToInt32(((dynamic)set).Item("List"));
                para = Convert.ToInt32(((dynamic)set).Item("Para"));
                pos = Convert.ToInt32(((dynamic)set).Item("Pos"));
            }
            catch { }
            finally { ReleaseCom(set); }
        }

        /// 커서를 옮긴다. 메모나 머리말·꼬리말 안에서는 한글이 SetPos 를 무시하므로 그 편집을 닫고 다시 옮긴다
        private static bool GoTo(dynamic hwp, object list, object para, object pos)
        {
            for (int i = 0; i < 3; i++)
            {
                try { hwp.SetPos(list, para, pos); } catch { }
                int l, p, at;
                GetCaretPos(hwp, out l, out p, out at);
                if (l == Convert.ToInt32(list)) return true;
                try { hwp.Run("Cancel"); } catch { }
                try { hwp.Run("CloseEx"); } catch { }
            }
            return false;
        }

        private static bool IsMemoList(dynamic hwp, int list, Dictionary<int, bool> cache)
        {
            if (list == 0) return false;
            bool isMemo;
            if (cache.TryGetValue(list, out isMemo)) return isMemo;
            object ctrl = null;
            try
            {
                ctrl = hwp.ParentCtrl;
                isMemo = ctrl != null && Convert.ToString(((dynamic)ctrl).CtrlID) == "%%me";
            }
            catch { isMemo = false; }
            finally { ReleaseCom(ctrl); }
            cache[list] = isMemo;
            return isMemo;
        }

        private static bool FindNthForwardFrom(dynamic hwp, string searchText, int nth, bool fromDocBegin, bool exactCell, out int matchedSteps, bool strict = false)
        {
            matchedSteps = 0;
            if (string.IsNullOrEmpty(searchText)) return false;
            int target = nth < 1 ? 1 : nth;
            string normSearch = exactCell ? NormalizeCellText(searchText) : "";

            if (fromDocBegin)
            {
                try { hwp.Run("Cancel"); } catch { }
                GoTo(hwp, 0, 0, 0);
                try { hwp.Run("MoveDocBegin"); } catch { }
            }

            int prevSL = -1, prevSP = -1, prevSPos = -1;
            int prevEL = -1, prevEP = -1, prevEPos = -1;
            var seenPositions = new HashSet<string>(StringComparer.Ordinal);
            var memoLists = new Dictionary<int, bool>();
            bool anyMatched = false;
            int maxScans = exactCell ? (strict ? Math.Max(400, target * 60) : Math.Max(80, target * 25)) : target + 4;

            int startL = 0, startP = 0, startPos = 0;
            if (strict)
            {
                strictFindRetried = false;
                if (!fromDocBegin) GetCaretPos(hwp, out startL, out startP, out startPos);
            }

            for (int scan = 1; scan <= maxScans; scan++)
            {
                bool ok = ExecRepeatFind(hwp, searchText, 0, strict);
                if (strict && ok && !HasSelection(hwp))
                {
                    // 문서 끝에 닿으면 선택 없이 true 를 돌려준다. 첫 탐색에서는 직전 탐색의 상태가 남은 것일 수 있어
                    // 시작 위치에서 다시 찾고, 그 뒤에는 '더 없음'으로 본다. 메모를 거친 뒤에는 한 번으로 풀리지 않아 세 번까지 찾는다
                    if (scan > 1) return false;
                    strictFindRetried = true;
                    ok = false;
                    for (int retry = 0; retry < 3 && !ok; retry++)
                    {
                        try { hwp.Run("Cancel"); } catch { }
                        GoTo(hwp, startL, startP, startPos);
                        ok = ExecRepeatFind(hwp, searchText, 0, true) && HasSelection(hwp);
                    }
                }
                if (!ok)
                {
                    // 첫 시도(문서 시작)에서 Direction=0으로 못 찾으면 Direction=2(전체) 폴백
                    if (scan == 1 && fromDocBegin && !strict)
                    {
                        ok = ExecRepeatFind(hwp, searchText, 2);
                    }
                    if (!ok) break;
                }

                int sL, sP, sPos, eL, eP, ePos, selMode;
                bool hasSel = TryGetSelectionRange(hwp, out sL, out sP, out sPos, out eL, out eP, out ePos, out selMode);

                // 문서 처음으로 되돌아가 시작 위치보다 앞에서 찾은 결과는 쓰지 않는다
                if (strict && !fromDocBegin && hasSel
                    && ((sL == startL && (sP < startP || (sP == startP && sPos < startPos))) || (sL > 0 && sL < startL && !IsMemoList(hwp, sL, memoLists))))
                    return false;

                // 같은 위치에서 제자리걸음한 경우 선택 끝으로 커서를 옮긴 뒤 한 번 더 앞으로 탐색
                if (scan > 1 && hasSel && sL == prevSL && sP == prevSP && sPos == prevSPos)
                {
                    try { hwp.Run("Cancel"); } catch { }
                    GoTo(hwp, prevEL, prevEP, prevEPos);
                    if (!ExecRepeatFind(hwp, searchText, 0, strict)) break;
                    hasSel = TryGetSelectionRange(hwp, out sL, out sP, out sPos, out eL, out eP, out ePos, out selMode);
                    if (hasSel && sL == prevSL && sP == prevSP && sPos == prevSPos) break;
                }

                if (hasSel)
                {
                    string posKey = sL + ":" + sP + ":" + sPos;
                    if (!seenPositions.Add(posKey)) break;
                    prevSL = sL; prevSP = sP; prevSPos = sPos;
                    prevEL = eL; prevEP = eP; prevEPos = ePos;

                    // 메모 내용(→ 「수정문」 등)은 본문이 아니므로 순번에 넣지 않는다
                    if (IsMemoList(hwp, sL, memoLists))
                    {
                        // 메모 안에서 이어 찾으면 본문으로 돌아오지 못한다. 메모를 닫으면 메모가 달린 본문 자리로 나온다
                        maxScans++;
                        try { hwp.Run("Cancel"); } catch { }
                        try { hwp.Run("CloseEx"); } catch { }
                        continue;
                    }
                }

                if (exactCell)
                {
                    bool isExact = false;
                    if (hasSel && sL == eL && sP == eP && (strict || sPos <= 4))
                    {
                        string cellText = NormalizeCellText(GetParagraphTextAt(hwp, sL, sP));
                        isExact = string.Equals(cellText, normSearch, strict ? StringComparison.Ordinal : StringComparison.OrdinalIgnoreCase);
                        if (!isExact && strict && sPos == 0 && cellText.EndsWith(normSearch, StringComparison.Ordinal))
                        {
                            // 자동 번호만 덧붙은 칸: 찾은 범위가 문단 전체와 같으면 같은 칸이다
                            int pL, pP, pPos, qL, qP, qPos, pMode;
                            isExact = TryGetSelectionRange(hwp, out pL, out pP, out pPos, out qL, out qP, out qPos, out pMode) && qP == eP && qPos == ePos;
                        }
                    }
                    if (!isExact)
                    {
                        if (hasSel)
                        {
                            try { hwp.Run("Cancel"); } catch { }
                            GoTo(hwp, eL, eP, ePos);
                        }
                        continue;
                    }
                    // 정확한 셀 일치: 원래 대상 문구 범위를 다시 선택
                    if (hasSel)
                    {
                        try { hwp.Run("Cancel"); } catch { }
                        GoTo(hwp, sL, sP, sPos);
                        ExecRepeatFind(hwp, searchText, 0, strict);
                    }
                }

                anyMatched = true;
                matchedSteps++;
                if (matchedSteps >= target)
                {
                    return true;
                }

                if (hasSel)
                {
                    try { hwp.Run("Cancel"); } catch { }
                    GoTo(hwp, eL, eP, ePos);
                }
            }

            // 본문을 고치는 탐색은 정확히 N번째가 아니면 실패로 처리한다(가까운 다른 위치로 대신하지 않음)
            if (strict) return false;
            if (anyMatched && matchedSteps < target && matchedSteps > 0 && fromDocBegin)
            {
                int dummy;
                return FindNthForwardFrom(hwp, searchText, matchedSteps, true, exactCell, out dummy);
            }
            return anyMatched;
        }

        private static bool FindNthForward(dynamic hwp, string searchText, int nth, out int matchedSteps)
        {
            return FindNthForwardFrom(hwp, searchText, nth, true, false, out matchedSteps);
        }

        private static bool TryAdvanceToSelectionEnd(dynamic hwp, out int endL, out int endP, out int endPos)
        {
            endL = endP = endPos = 0;
            int sL, sP, sPos, selMode;
            if (!TryGetSelectionRange(hwp, out sL, out sP, out sPos, out endL, out endP, out endPos, out selMode))
            {
                return false;
            }
            try { hwp.Run("Cancel"); } catch { }
            GoTo(hwp, endL, endP, endPos);
            return true;
        }

        private static bool TryLocateHop(dynamic hwp, string hopText, int hopOcc, bool fromDocBegin, out int endL, out int endP, out int endPos, bool strict = false)
        {
            endL = endP = endPos = 0;
            if (string.IsNullOrEmpty(hopText)) return false;
            List<string> cands = strict ? StrictCandidates(hopText) : BuildLocateCandidates(hopText);
            foreach (string cand in cands)
            {
                if (cand.Length < 3) continue;
                int steps;
                if (FindNthForwardFrom(hwp, cand, hopOcc, fromDocBegin, false, out steps, strict))
                {
                    if (TryAdvanceToSelectionEnd(hwp, out endL, out endP, out endPos))
                    {
                        return true;
                    }
                }
            }
            return false;
        }

        private static bool TryLocateNeedleFromPos(dynamic hwp, int startL, int startP, int startPos, string needle, int occ, bool exactCell, out string matchedNeedle)
        {
            matchedNeedle = needle;
            var cands = BuildLocateCandidates(needle);
            foreach (string cand in cands)
            {
                try { hwp.Run("Cancel"); } catch { }
                GoTo(hwp, startL, startP, startPos);
                int steps;
                if (FindNthForwardFrom(hwp, cand, occ, false, exactCell, out steps))
                {
                    matchedNeedle = cand;
                    return true;
                }
            }
            if (exactCell)
            {
                foreach (string cand in cands)
                {
                    try { hwp.Run("Cancel"); } catch { }
                    GoTo(hwp, startL, startP, startPos);
                    int steps;
                    if (FindNthForwardFrom(hwp, cand, occ, false, false, out steps))
                    {
                        matchedNeedle = cand;
                        return true;
                    }
                }
            }
            return false;
        }

        private static bool TryLocateViaContext(dynamic hwp, string needle, string context, int targetCtxOcc, int targetInCtxOcc, out string matchedNeedle)
        {
            matchedNeedle = context;
            var ctxCandidates = BuildLocateCandidates(context);
            foreach (string ctxCand in ctxCandidates)
            {
                if (ctxCand.Length < 3) continue;
                int steps;
                if (!FindNthForward(hwp, ctxCand, targetCtxOcc, out steps)) continue;

                matchedNeedle = ctxCand;

                // 문맥이 찾아졌으면 그 시작 위치에서 실제 대상 문구(needle)만 정확히 하이라이트 시도
                if (!string.IsNullOrEmpty(needle) && ctxCand.Length > needle.Length)
                {
                    int cSL, cSP, cSPos, cEL, cEP, cEPos, cMode;
                    if (TryGetSelectionRange(hwp, out cSL, out cSP, out cSPos, out cEL, out cEP, out cEPos, out cMode))
                    {
                        bool refined = false;
                        var needleCands = BuildLocateCandidates(needle);
                        foreach (string nCand in needleCands)
                        {
                            if (nCand.Length < 2) continue;
                            try { hwp.Run("Cancel"); } catch { }
                            GoTo(hwp, cSL, cSP, cSPos);

                            bool stepOk = true;
                            int nSL = -1, nSP = -1, nSPos = -1, nEL = -1, nEP = -1, nEPos = -1, nMode = 0;
                            for (int k = 1; k <= targetInCtxOcc; k++)
                            {
                                if (!ExecRepeatFind(hwp, nCand, 0))
                                {
                                    stepOk = false;
                                    break;
                                }
                                TryGetSelectionRange(hwp, out nSL, out nSP, out nSPos, out nEL, out nEP, out nEPos, out nMode);
                            }
                            if (stepOk && nSL == cSL && nSP == cSP)
                            {
                                refined = true;
                                matchedNeedle = nCand;
                                break;
                            }
                        }
                        if (!refined)
                        {
                            int restoreSteps;
                            FindNthForward(hwp, ctxCand, steps > 0 ? steps : targetCtxOcc, out restoreSteps);
                        }
                    }
                }
                return true;
            }
            return false;
        }

        private static List<IntPtr> FreezeChildRedraw(IntPtr topHwnd)
        {
            var frozen = new List<IntPtr>();
            if (topHwnd == IntPtr.Zero || IsIconic(topHwnd)) return frozen;
            try
            {
                EnumChildWindows(topHwnd, (child, lParam) =>
                {
                    if (child != IntPtr.Zero && IsWindowVisible(child))
                    {
                        SendMessage(child, WM_SETREDRAW, IntPtr.Zero, IntPtr.Zero);
                        frozen.Add(child);
                    }
                    return true;
                }, IntPtr.Zero);
            }
            catch { }
            return frozen;
        }

        private static bool LocateInHwp(
            dynamic hwp,
            string rawNeedle,
            string rawContext,
            string rawAnchor,
            int occurrence,
            int contextOccurrence,
            int inContextOccurrence,
            int anchorOccurrence,
            string rawHop1,
            int hop1Occurrence,
            string rawHop2,
            int hop2Occurrence,
            int hop2DocOccurrence,
            int afterHopsOccurrence,
            int afterHop1Occurrence,
            bool exactCell,
            bool focusWindow,
            out string matchedNeedle
        )
        {
            string needle = (rawNeedle ?? "").Trim();
            string context = (rawContext ?? "").Trim();
            string anchor = (rawAnchor ?? "").Trim();
            string hop1 = (rawHop1 ?? "").Trim();
            string hop2 = (rawHop2 ?? "").Trim();
            matchedNeedle = !string.IsNullOrEmpty(needle) ? needle : (!string.IsNullOrEmpty(context) ? context : anchor);
            int targetOcc = occurrence < 1 ? 1 : occurrence;
            int targetCtxOcc = contextOccurrence < 1 ? 1 : contextOccurrence;
            int targetInCtxOcc = inContextOccurrence < 1 ? 1 : inContextOccurrence;
            int targetAnchorOcc = anchorOccurrence < 1 ? 1 : anchorOccurrence;
            int targetHop1Occ = hop1Occurrence < 1 ? 1 : hop1Occurrence;
            int targetHop2Occ = hop2Occurrence < 1 ? 1 : hop2Occurrence;
            int targetHop2DocOcc = hop2DocOccurrence < 1 ? 1 : hop2DocOccurrence;
            int targetAfterHopsOcc = afterHopsOccurrence < 1 ? 1 : afterHopsOccurrence;
            int targetAfterHop1Occ = afterHop1Occurrence < 1 ? 1 : afterHop1Occurrence;

            // 탐색 실패 시 원위치 복원을 위해 현재 커서 저장
            object origList = 0, origPara = 0, origPos = 0;
            bool hasOrigPos = false;
            try
            {
                var p = hwp.GetPos();
                if (p != null)
                {
                    origList = p[0];
                    origPara = p[1];
                    origPos = p[2];
                    hasOrigPos = true;
                }
            }
            catch { }

            long topHwndVal = SafeHwnd(hwp);
            IntPtr topPtr = topHwndVal != 0 ? new IntPtr(topHwndVal) : IntPtr.Zero;
            // 첫 페이지 이동 및 중간 앵커 탐색 동안 자식 뷰 리페인트를 잠궈 화면 깜빡임 없이 바로 이동한 것처럼 표시
            List<IntPtr> frozenChildren = FreezeChildRedraw(topPtr);

            bool found = false;
            bool hasFinalSel = false;
            int fSL = 0, fSP = 0, fSPos = 0, fEL = 0, fEP = 0, fEPos = 0, fMode = 0;

            try
            {
                // 1) 문서 내 유일한 같은 문단 문맥(contextOccurrence == 1)이 있으면 1회 탐색으로 가장 정확하게 이동
                if (!string.IsNullOrEmpty(context) && (string.IsNullOrEmpty(needle) || context.Length > needle.Length) && targetCtxOcc == 1)
                {
                    found = TryLocateViaContext(hwp, needle, context, targetCtxOcc, targetInCtxOcc, out matchedNeedle);
                }

                // 2) 표 셀("55", "23.8" 등)이나 반복 문맥은 직전 앵커(표 제목/고유 문단 -> 행 제목)를 거쳐 대상 셀로 정밀 이동
                if (!found && !string.IsNullOrEmpty(needle) && (!string.IsNullOrEmpty(hop1) || !string.IsNullOrEmpty(hop2)))
                {
                    if (!string.IsNullOrEmpty(hop1))
                    {
                        int h1L, h1P, h1Pos;
                        if (TryLocateHop(hwp, hop1, targetHop1Occ, true, out h1L, out h1P, out h1Pos))
                        {
                            if (!string.IsNullOrEmpty(hop2))
                            {
                                int h2L, h2P, h2Pos;
                                if (TryLocateHop(hwp, hop2, targetHop2Occ, false, out h2L, out h2P, out h2Pos))
                                {
                                    found = TryLocateNeedleFromPos(hwp, h2L, h2P, h2Pos, needle, targetAfterHopsOcc, exactCell, out matchedNeedle);
                                }
                                if (!found)
                                {
                                    found = TryLocateNeedleFromPos(hwp, h1L, h1P, h1Pos, needle, targetAfterHop1Occ, exactCell, out matchedNeedle);
                                }
                            }
                            else
                            {
                                found = TryLocateNeedleFromPos(hwp, h1L, h1P, h1Pos, needle, targetAfterHopsOcc, exactCell, out matchedNeedle);
                            }
                        }
                    }

                    if (!found && !string.IsNullOrEmpty(hop2))
                    {
                        int h2L, h2P, h2Pos;
                        if (TryLocateHop(hwp, hop2, targetHop2DocOcc, true, out h2L, out h2P, out h2Pos))
                        {
                            found = TryLocateNeedleFromPos(hwp, h2L, h2P, h2Pos, needle, targetAfterHopsOcc, exactCell, out matchedNeedle);
                        }
                    }
                }

                // 3) 반복 문맥(contextOccurrence > 1) 폴백
                if (!found && !string.IsNullOrEmpty(context) && (string.IsNullOrEmpty(needle) || context.Length > needle.Length))
                {
                    found = TryLocateViaContext(hwp, needle, context, targetCtxOcc, targetInCtxOcc, out matchedNeedle);
                }

                // 4) 문단 선두 앵커(anchor — 수식·인라인 개체가 끼어 context 매칭이 실패한 경우)로 해당 문단 위치로 이동
                if (!found && !string.IsNullOrEmpty(anchor))
                {
                    var anchorCandidates = BuildLocateCandidates(anchor);
                    foreach (string aCand in anchorCandidates)
                    {
                        if (aCand.Length < 3) continue;
                        int steps;
                        if (FindNthForward(hwp, aCand, targetAnchorOcc, out steps))
                        {
                            found = true;
                            matchedNeedle = aCand;
                            break;
                        }
                    }
                }

                // 5) 앵커/문맥 탐색이 없거나 실패한 경우, 대상 문구의 정확한 N번째 출현 위치로 이동
                if (!found && !string.IsNullOrEmpty(needle))
                {
                    var candidates = BuildLocateCandidates(needle);
                    if (exactCell)
                    {
                        foreach (string cand in candidates)
                        {
                            int steps;
                            if (FindNthForwardFrom(hwp, cand, targetOcc, true, true, out steps))
                            {
                                found = true;
                                matchedNeedle = cand;
                                break;
                            }
                        }
                    }
                    if (!found)
                    {
                        foreach (string cand in candidates)
                        {
                            int steps;
                            if (FindNthForward(hwp, cand, targetOcc, out steps))
                            {
                                found = true;
                                matchedNeedle = cand;
                                break;
                            }
                        }
                    }
                }

                if (found)
                {
                    hasFinalSel = TryGetSelectionRange(hwp, out fSL, out fSP, out fSPos, out fEL, out fEP, out fEPos, out fMode);
                }
                else if (hasOrigPos)
                {
                    // 못 찾았을 때는 첫 페이지에 머물지 않고 원래 커서 위치로 조용히 복원
                    try { hwp.Run("Cancel"); } catch { }
                    GoTo(hwp, origList, origPara, origPos);
                }
            }
            finally
            {
                // 자식 뷰 리페인트 잠금 해제
                if (frozenChildren != null)
                {
                    foreach (IntPtr child in frozenChildren)
                    {
                        try { SendMessage(child, WM_SETREDRAW, new IntPtr(1), IntPtr.Zero); } catch { }
                    }
                }
                // 잠금 해제 직후 최종 위치에서 1회 재선택해 뷰포트가 대상 위치로 확실히 스크롤되도록 보장
                if (found && hasFinalSel && !string.IsNullOrEmpty(matchedNeedle))
                {
                    try { hwp.Run("Cancel"); } catch { }
                    GoTo(hwp, fSL, fSP, fSPos);
                    try { ExecRepeatFind(hwp, matchedNeedle, 0); } catch { }
                }
                if (topPtr != IntPtr.Zero)
                {
                    try
                    {
                        RedrawWindow(topPtr, IntPtr.Zero, IntPtr.Zero, RDW_INVALIDATE | RDW_ERASE | RDW_FRAME | RDW_ALLCHILDREN | RDW_UPDATENOW);
                    }
                    catch { }
                }
            }

            if (focusWindow && topPtr != IntPtr.Zero)
            {
                if (IsIconic(topPtr)) ShowWindow(topPtr, SW_RESTORE);
                SetForegroundWindow(topPtr);
            }

            return found;
        }

        private static string GetSelectedTextTrimmed(dynamic hwp)
        {
            try
            {
                var raw = ExportText(hwp, "TEXT", "saveblock");
                string text = raw == null ? "" : Convert.ToString(raw);
                text = (text ?? "").Replace("\r\n", "\n").Replace("\r", "\n");
                if (text.EndsWith("\n")) text = text.TrimEnd('\n');
                return text;
            }
            catch
            {
                return "";
            }
        }

        private static string NormalizeSpecialSpacesOnly(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var sb = new StringBuilder(s.Length);
            foreach (char ch in s)
            {
                if (ch == '\u00A0' || (ch >= '\u2000' && ch <= '\u200B') || ch == '\u202F' || ch == '\u205F' || ch == '\u3000' || ch == '\t')
                    sb.Append(' ');
                else
                    sb.Append(ch);
            }
            return sb.ToString();
        }

        private static bool MatchesExpectedPatchSelection(string selectedText, string expectedFind, string expectedReplace)
        {
            if (string.Equals(selectedText, expectedFind, StringComparison.Ordinal)) return true;
            if (selectedText == null || expectedFind == null) return false;
            // 특수 공백이 일반 공백으로 내보내지는 경우에만 동일 길이 비교 허용 (단, 공백만 바꾸는 수정은 정확 비교만 허용)
            string normSel = NormalizeSpecialSpacesOnly(selectedText);
            string normFind = NormalizeSpecialSpacesOnly(expectedFind);
            string normRep = NormalizeSpecialSpacesOnly(expectedReplace ?? "");
            if (normFind != normRep && selectedText.Length == expectedFind.Length && string.Equals(normSel, normFind, StringComparison.Ordinal))
            {
                return true;
            }
            return false;
        }

        /// 원문 그대로, 그리고 한글이 특수 공백을 일반 공백으로 다루는 경우만 함께 시도한다
        private static List<string> StrictCandidates(string text)
        {
            var list = new List<string> { text };
            string norm = NormalizeSpecialSpacesOnly(text);
            if (!string.Equals(norm, text, StringComparison.Ordinal)) list.Add(norm);
            return list;
        }

        private static bool StrictFindFrom(dynamic hwp, int l, int p, int pos, string text, int occ, bool exactCell)
        {
            foreach (string cand in StrictCandidates(text))
            {
                try { hwp.Run("Cancel"); } catch { }
                GoTo(hwp, l, p, pos);
                int steps;
                if (FindNthForwardFrom(hwp, cand, occ, false, exactCell, out steps, true)) return true;
            }
            return false;
        }

        private static bool StrictFindInDoc(dynamic hwp, string text, int occ, bool exactCell)
        {
            foreach (string cand in StrictCandidates(text))
            {
                int steps;
                if (FindNthForwardFrom(hwp, cand, occ, true, exactCell, out steps, true)) return true;
            }
            return false;
        }

        /// 한글의 TEXT 내보내기는 ANSI 에 없는 글자(원형 글머리표 등)를 &#9702; 꼴로 바꿔 주므로 원래 글자로 되돌린다
        private static string DecodeEntities(string s)
        {
            if (string.IsNullOrEmpty(s) || s.IndexOf("&#", StringComparison.Ordinal) < 0) return s ?? "";
            return System.Text.RegularExpressions.Regex.Replace(s, "&#(\\d{1,7});", m =>
            {
                int code = int.Parse(m.Groups[1].Value);
                return code > 0 && code <= 0x10FFFF && (code < 0xD800 || code > 0xDFFF) ? char.ConvertFromUtf32(code) : m.Value;
            });
        }

        /// 자동 번호가 앞에 붙는 것만 다르면 같은 문단으로 본다
        private static bool SameParagraphText(string fromHwp, string expected)
        {
            string a = CompactForCompare(fromHwp), b = CompactForCompare(expected);
            return a == b || (b.Length > 0 && a.EndsWith(b, StringComparison.Ordinal));
        }

        private static string CompactForCompare(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            s = DecodeEntities(s);
            var sb = new StringBuilder(s.Length);
            foreach (char ch in s)
            {
                if (char.IsWhiteSpace(ch) || char.IsControl(ch) || (ch >= '\u2000' && ch <= '\u200B') || ch == '\uFEFF') continue;
                sb.Append(ch);
            }
            return sb.ToString();
        }

        /// 같은 칸의 앞 문단, 없으면 바로 왼쪽(앞) 칸의 마지막 문단
        private static string GetPreviousParagraphText(dynamic hwp, int list, int para)
        {
            if (para > 0) return GetParagraphTextAt(hwp, list, para - 1);
            object posSet = null;
            try
            {
                hwp.Run("Cancel");
                hwp.SetPos(list, para, 0);
                hwp.Run("TableLeftCell");
                hwp.Run("MoveListEnd");
                posSet = hwp.GetPosBySet();
                int prevList = Convert.ToInt32(((dynamic)posSet).Item("List"));
                int prevPara = Convert.ToInt32(((dynamic)posSet).Item("Para"));
                if (prevList == list) return "";
                return GetParagraphTextAt(hwp, prevList, prevPara);
            }
            catch { return ""; }
            finally { ReleaseCom(posSet); }
        }

        /// 지금 선택된 곳이 정말 고칠 문단인지 원문과 앞뒤 글자로 확인하고, 같은 범위를 다시 선택해 둔다
        private static bool ConfirmPatchTarget(dynamic hwp, Dictionary<string, object> entry, string find, string replace, bool checkPrev = false)
        {
            int sL, sP, sPos, eL, eP, ePos, mode;
            if (!TryGetSelectionRange(hwp, out sL, out sP, out sPos, out eL, out eP, out ePos, out mode)) return false;
            if (sL != eL || sP != eP) return false;
            string selText = DecodeEntities(GetSelectedTextTrimmed(hwp));
            // 자동 번호가 있는 문단(표·그림 제목)은 선택한 글자 앞에 번호가 덧붙어 나온다. 선택 길이가 찾을말과 같을 때만 번호를 뗀다
            if (selText.Length > find.Length && ePos - sPos == find.Length) selText = selText.Substring(selText.Length - find.Length);
            if (!MatchesExpectedPatchSelection(selText, find, replace)) return false;

            string para = CompactForCompare(GetParagraphTextAt(hwp, sL, sP));
            string expected = CompactForCompare(GetObjStr(entry, "before") + find + GetObjStr(entry, "after"));
            bool matches = GetObjBool(entry, "atEnd")
                ? para.EndsWith(expected, StringComparison.Ordinal)
                : para.IndexOf(expected, StringComparison.Ordinal) >= 0;
            if (!matches) return false;

            // 이미 같은 수정이 들어가 있으면 다시 넣지 않는다
            string inserted = CompactForCompare(replace);
            if (inserted.IndexOf(CompactForCompare(find), StringComparison.Ordinal) >= 0
                && inserted.Length > CompactForCompare(find).Length
                && para.IndexOf(CompactForCompare(GetObjStr(entry, "before") + replace + GetObjStr(entry, "after")), StringComparison.Ordinal) >= 0) return false;

            if ((checkPrev || (strictFindRetried && GetObjBool(entry, "exactCell"))) && GetObjBool(entry, "hasPrev")
                && !SameParagraphText(GetPreviousParagraphText(hwp, sL, sP), GetObjStr(entry, "prev"))) return false;

            try { hwp.Run("Cancel"); } catch { }
            GoTo(hwp, sL, sP, sPos);
            if (!ExecRepeatFind(hwp, selText, 0, true)) return false;
            if (!HasSelection(hwp))
            {
                GoTo(hwp, sL, sP, sPos);
                if (!ExecRepeatFind(hwp, selText, 0, true)) return false;
            }
            int cSL, cSP, cSPos, cEL, cEP, cEPos, cMode;
            return TryGetSelectionRange(hwp, out cSL, out cSP, out cSPos, out cEL, out cEP, out cEPos, out cMode)
                && cSL == sL && cSP == sP && cSPos == sPos && cEL == eL && cEP == eP && cEPos == ePos;
        }

        private static bool SelectPatchTarget(dynamic hwp, Dictionary<string, object> entry, string find, string replace)
        {
            string context = GetObjStr(entry, "context");
            string hop1 = GetObjStr(entry, "hop1");
            string hop2 = GetObjStr(entry, "hop2");
            bool exactCell = GetObjBool(entry, "exactCell");
            int afterHops = Math.Max(1, GetObjInt(entry, "afterHopsOccurrence", 1));

            // 0) 본문 문단은 번호로 바로 가서 그 문단 안에서만 찾는다. 문서 전체를 훑으면 같은 말이 든 메모에 걸리거나 직전 탐색의 영향을 받는다
            int bodyPara = GetObjInt(entry, "bodyPara", -1);
            if (bodyPara >= 0 && GoTo(hwp, 0, bodyPara, 0))
            {
                string probe = CompactForCompare(GetParagraphTextAt(hwp, 0, bodyPara));
                if (probe.IndexOf(CompactForCompare(GetObjStr(entry, "before") + find + GetObjStr(entry, "after")), StringComparison.Ordinal) >= 0
                    && StrictFindFrom(hwp, 0, bodyPara, 0, find, Math.Max(1, GetObjInt(entry, "inParaOccurrence", 1)), false)
                    && ConfirmPatchTarget(hwp, entry, find, replace))
                {
                    int bL, bP, bPos, bEL, bEP, bEPos, bMode;
                    if (TryGetSelectionRange(hwp, out bL, out bP, out bPos, out bEL, out bEP, out bEPos, out bMode) && bL == 0 && bP == bodyPara) return true;
                }
            }

            // 1) 같은 문단의 앞뒤 문맥
            if (context.Length > find.Length)
            {
                if (StrictFindInDoc(hwp, context, Math.Max(1, GetObjInt(entry, "contextOccurrence", 1)), false))
                {
                    int cSL, cSP, cSPos, cEL, cEP, cEPos, cMode;
                    if (TryGetSelectionRange(hwp, out cSL, out cSP, out cSPos, out cEL, out cEP, out cEPos, out cMode)
                        && StrictFindFrom(hwp, cSL, cSP, cSPos, find, Math.Max(1, GetObjInt(entry, "inContextOccurrence", 1)), false)
                        && ConfirmPatchTarget(hwp, entry, find, replace)) return true;
                }
            }

            // 2) 표 제목/고유 문단(hop1) -> 행 제목(hop2) -> 대상 셀
            int l = 0, p = 0, pos = 0;
            if (hop1.Length > 0 && TryLocateHop(hwp, hop1, Math.Max(1, GetObjInt(entry, "hop1Occurrence", 1)), true, out l, out p, out pos, true))
            {
                if (hop2.Length > 0)
                {
                    int l2 = 0, p2 = 0, pos2 = 0;
                    if (TryLocateHop(hwp, hop2, Math.Max(1, GetObjInt(entry, "hop2Occurrence", 1)), false, out l2, out p2, out pos2, true)
                        && StrictFindFrom(hwp, l2, p2, pos2, find, afterHops, exactCell)
                        && ConfirmPatchTarget(hwp, entry, find, replace)) return true;
                }
                if (StrictFindFrom(hwp, l, p, pos, find, Math.Max(1, GetObjInt(entry, "afterHop1Occurrence", 1)), exactCell)
                    && ConfirmPatchTarget(hwp, entry, find, replace)) return true;
            }
            if (hop2.Length > 0
                && TryLocateHop(hwp, hop2, Math.Max(1, GetObjInt(entry, "hop2DocOccurrence", 1)), true, out l, out p, out pos, true)
                && StrictFindFrom(hwp, l, p, pos, find, afterHops, exactCell)
                && ConfirmPatchTarget(hwp, entry, find, replace)) return true;

            // 3) 문서 처음부터 정확히 N번째
            return StrictFindInDoc(hwp, find, Math.Max(1, GetObjInt(entry, "occurrence", 1)), exactCell)
                && ConfirmPatchTarget(hwp, entry, find, replace, exactCell);
        }

        private static string GetObjStr(Dictionary<string, object> d, string key)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return "";
            return Convert.ToString(d[key]) ?? "";
        }

        private static int GetObjInt(Dictionary<string, object> d, string key, int defVal)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return defVal;
            try { return Convert.ToInt32(d[key]); } catch { return defVal; }
        }

        private static bool GetObjBool(Dictionary<string, object> d, string key)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return false;
            try { return Convert.ToBoolean(d[key]); } catch { return false; }
        }

        /// 한 문단 안의 범위를 선택한다. 정확히 그 범위가 잡혔을 때만 true
        private static bool SelectRange(dynamic hwp, int list, int para, int start, int end)
        {
            try { hwp.Run("Cancel"); } catch { }
            if (!GoTo(hwp, list, para, start)) return false;
            try { hwp.SelectText(para, start, para, end); } catch { return false; }
            int sL, sP, sPos, eL, eP, ePos, mode;
            return TryGetSelectionRange(hwp, out sL, out sP, out sPos, out eL, out eP, out ePos, out mode)
                && sL == list && eL == list && sP == para && eP == para && sPos == start && ePos == end;
        }

        private static readonly string[] CharShapeItems = BuildCharShapeItems();

        private static string[] BuildCharShapeItems()
        {
            var list = new List<string> { "Height", "TextColor", "ShadeColor", "Bold", "Italic", "UnderlineType", "UnderlineShape", "UnderlineColor",
                "StrikeOutType", "StrikeOutShape", "StrikeOutColor", "OutLineType", "ShadowType", "ShadowColor", "ShadowOffsetX", "ShadowOffsetY",
                "Emboss", "Engrave", "SuperScript", "SubScript", "DiacSymMark", "UseFontSpace", "UseKerning" };
            foreach (string lang in new[] { "Hangul", "Latin", "Hanja", "Japanese", "Other", "Symbol", "User" })
                foreach (string name in new[] { "FaceName", "FontType", "Ratio", "Spacing", "Offset", "Size" })
                    list.Add(name + lang);
            return list.ToArray();
        }

        /// 지금 선택한 글자의 글자 모양. 읽지 못하면 null
        private static object ReadCharShape(dynamic hwp)
        {
            object action = null, set = null;
            try
            {
                action = hwp.CreateAction("CharShape");
                set = ((dynamic)action).CreateSet();
                ((dynamic)action).GetDefault((dynamic)set);
                return set;
            }
            catch { ReleaseCom(set); return null; }
            finally { ReleaseCom(action); }
        }

        private static bool SameCharShape(object a, object b)
        {
            foreach (string name in CharShapeItems)
            {
                string x = "", y = "";
                try { x = Convert.ToString(((dynamic)a).Item(name)); } catch { }
                try { y = Convert.ToString(((dynamic)b).Item(name)); } catch { }
                if (!string.Equals(x, y, StringComparison.Ordinal)) return false;
            }
            return true;
        }

        /// 선택한 글(find)을 replace 로 바꾼다. 실제로 달라지는 글자만 바꾸고, 새 글자에는 원래 그 자리의 글자 모양을 입힌다.
        /// 문단 끝까지 지우고 다시 쓰면 한글은 앞 글자가 아니라 문단 끝에 남은 글자 모양을 따르기 때문이다
        private static void ReplaceSelectedText(dynamic hwp, string find, string replace)
        {
            int sL, sP, sPos, eL, eP, ePos, mode;
            if (!TryGetSelectionRange(hwp, out sL, out sP, out sPos, out eL, out eP, out ePos, out mode) || sL != eL || sP != eP || ePos <= sPos)
            {
                if (replace.Length == 0) hwp.Run("Delete");
                else InsertPlainText(hwp, replace);
                return;
            }
            // 글자 수와 한글의 자리 수가 다르면(사이에 개체나 메모가 있으면) 글자 위치를 셈할 수 없어 통째로 바꾼다
            if (ePos - sPos != find.Length)
            {
                ReplaceRange(hwp, sL, sP, sPos, ePos, replace);
                return;
            }
            int head, tail;
            TrimSame(find, replace, out head, out tail);
            int from = sPos + head, to = ePos - tail;
            string oldText = find.Substring(head, find.Length - head - tail), newText = replace.Substring(head, replace.Length - head - tail);
            if (oldText.Length > 1 && newText.Length > 0 && IsMixedShape(hwp, sL, sP, from, to))
            {
                // 굵은 글자 등이 섞인 구간은 달라진 단어만 뒤에서부터 바꿔 나머지 글자 모양을 남긴다
                var hunks = DiffWords(oldText, newText);
                for (int i = hunks.Count - 1; i >= 0; i--)
                {
                    int at = hunks[i].Item1, len = hunks[i].Item2, h, t;
                    string was = oldText.Substring(at, len), now = hunks[i].Item3;
                    TrimSame(was, now, out h, out t);
                    ReplaceRange(hwp, sL, sP, from + at + h, from + at + len - t, now.Substring(h, now.Length - h - t));
                }
                return;
            }
            ReplaceRange(hwp, sL, sP, from, to, newText);
        }

        private static void TrimSame(string a, string b, out int head, out int tail)
        {
            head = 0; tail = 0;
            int max = Math.Min(a.Length, b.Length);
            while (head < max && a[head] == b[head]) head++;
            if (head > 0 && char.IsHighSurrogate(a[head - 1])) head--;
            while (tail < max - head && a[a.Length - 1 - tail] == b[b.Length - 1 - tail]) tail++;
            if (tail > 0 && char.IsLowSurrogate(a[a.Length - tail])) tail--;
        }

        private static bool IsMixedShape(dynamic hwp, int list, int para, int from, int to)
        {
            object one = null, all = null;
            try
            {
                if (!SelectRange(hwp, list, para, from, from + 1)) return false;
                one = ReadCharShape(hwp);
                if (!SelectRange(hwp, list, para, from, to)) return false;
                all = ReadCharShape(hwp);
                return one != null && all != null && !SameCharShape(one, all);
            }
            finally { ReleaseCom(one); ReleaseCom(all); }
        }

        /// 단어 단위로 비교해 바뀐 곳을 (옛 글의 자리, 길이, 새 글)로 돌려준다. 공백만 사이에 둔 곳은 하나로 묶는다
        private static List<Tuple<int, int, string>> DiffWords(string a, string b)
        {
            var x = SplitWords(a); var y = SplitWords(b);
            var lcs = new int[x.Count + 1, y.Count + 1];
            for (int i = x.Count - 1; i >= 0; i--)
                for (int j = y.Count - 1; j >= 0; j--)
                    lcs[i, j] = x[i] == y[j] ? lcs[i + 1, j + 1] + 1 : Math.Max(lcs[i + 1, j], lcs[i, j + 1]);
            var hunks = new List<Tuple<int, int, string>>();
            int p = 0, q = 0, pos = 0, start = 0, len = 0;
            var text = new StringBuilder(); var gap = new StringBuilder();
            bool open = false;
            while (p < x.Count || q < y.Count)
            {
                if (p < x.Count && q < y.Count && x[p] == y[q])
                {
                    if (open && string.IsNullOrWhiteSpace(x[p])) gap.Append(x[p]);
                    else if (open) { hunks.Add(Tuple.Create(start, len, text.ToString())); open = false; }
                    pos += x[p].Length; p++; q++;
                    continue;
                }
                if (!open) { open = true; start = pos; len = 0; text.Clear(); gap.Clear(); }
                if (gap.Length > 0) { text.Append(gap); len += gap.Length; gap.Clear(); }
                if (q >= y.Count || (p < x.Count && lcs[p + 1, q] >= lcs[p, q + 1])) { len += x[p].Length; pos += x[p].Length; p++; }
                else { text.Append(y[q]); q++; }
            }
            if (open) hunks.Add(Tuple.Create(start, len, text.ToString()));
            return hunks;
        }

        private static List<string> SplitWords(string s)
        {
            var list = new List<string>();
            foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(s, "[A-Za-z0-9]+|[\\uAC00-\\uD7A3]+|\\s+|[\\uD800-\\uDBFF][\\uDC00-\\uDFFF]|[\\s\\S]")) list.Add(m.Value);
            return list;
        }

        /// 한 문단의 from~to 를 text 로 바꾼다. from == to 면 끼워 넣는다
        private static void ReplaceRange(dynamic hwp, int list, int para, int from, int to, string text)
        {
            object shape = null, after = null, action = null;
            try
            {
                if (text.Length > 0)
                {
                    // 바뀌는 첫 글자의 모양을 따른다. 끼워 넣기만 할 때는 바로 앞 글자, 문단 맨 앞이면 바로 뒤 글자
                    int at = to > from ? from : Math.Max(0, from - 1);
                    if (SelectRange(hwp, list, para, at, at + 1)) shape = ReadCharShape(hwp);
                }
                if (to > from)
                {
                    if (!SelectRange(hwp, list, para, from, to)) throw new InvalidOperationException("selection");
                }
                else
                {
                    try { hwp.Run("Cancel"); } catch { }
                    int cL, cP, cPos;
                    GoTo(hwp, list, para, from);
                    GetCaretPos(hwp, out cL, out cP, out cPos);
                    if (cL != list || cP != para || cPos != from) throw new InvalidOperationException("caret");
                }
                if (text.Length == 0)
                {
                    if (to > from) hwp.Run("Delete");
                    return;
                }
                InsertPlainText(hwp, text);
                if (shape == null) return;
                int nL, nP, nPos;
                GetCaretPos(hwp, out nL, out nP, out nPos);
                if (nL != list || nP != para || nPos <= from || !SelectRange(hwp, list, para, from, nPos)) return;
                after = ReadCharShape(hwp);
                if (after == null || SameCharShape(shape, after)) return;
                action = hwp.CreateAction("CharShape");
                ((dynamic)action).Execute((dynamic)shape);
            }
            finally
            {
                ReleaseCom(action);
                ReleaseCom(shape);
                ReleaseCom(after);
            }
        }

        private static void InsertPlainText(dynamic hwp, string text)
        {
            dynamic act = hwp.HAction;
            dynamic pset = hwp.HParameterSet.HInsertText;
            act.GetDefault("InsertText", pset.HSet);
            pset.Text = text;
            act.Execute("InsertText", pset.HSet);
        }

        /// 고칠 글을 선택한다. 문단의 자리로 먼저 가고, 자리를 정하지 못한 것만 한글의 찾기로 찾는다.
        /// 찾기는 고정폭 빈칸이 든 글을 못 찾고, 메모를 거친 뒤에는 헛돈다
        private static bool SelectEntry(dynamic hwp, Dictionary<string, object> entry, string find, string replace, Dictionary<string, string> opts, ref Dictionary<string, List<int[]>> index)
        {
            return SelectMarkTarget(hwp, entry, find, opts, ref index) || SelectPatchTarget(hwp, entry, find, replace);
        }

        private static Dictionary<string, object> CmdPatchText(Dictionary<string, string> opts)
        {
            string patchesRaw = opts.ContainsKey("patches") ? (opts["patches"] ?? "") : "";
            if (string.IsNullOrWhiteSpace(patchesRaw))
                throw new ArgumentException("--patches <json> \uC635\uC158\uC774 \uD544\uC694\uD569\uB2C8\uB2E4.");

            var serializer = NewJson();
            var rawList = serializer.Deserialize<object[]>(patchesRaw);
            if (rawList == null || rawList.Length == 0)
                throw new ArgumentException("\uC801\uC6A9\uD560 \uD14D\uC2A4\uD2B8 \uBCC0\uACBD \uBAA9\uB85D\uC774 \uBE44\uC5B4 \uC788\uC2B5\uB2C8\uB2E4.");

            string backupDir = opts.ContainsKey("backup-dir") && !string.IsNullOrWhiteSpace(opts["backup-dir"])
                ? Path.GetFullPath(opts["backup-dir"])
                : "";
            if (!string.IsNullOrEmpty(backupDir)) Directory.CreateDirectory(backupDir);

            List<RotHwp> allItems = null;
            try
            {
                var item = SelectInstance(opts, out allItems);
                dynamic hwp = item.Hwp;
                TryRegisterSecurityModule(hwp);

                var info = DescribeInstance(item);
                string docPath = Convert.ToString(info["docPath"]);
                VerifyDocumentIdentity(opts, info);
                EnsureEditable(hwp);
                // 고친 뒤 저장까지 할 때는 사용자가 아직 저장하지 않은 수정이 함께 저장되지 않게 한다
                bool saveAfter = Opt(opts, "save") == "true";
                if (saveAfter && Convert.ToBoolean(info["isModified"]))
                    return new Dictionary<string, object>
                    {
                        { "ok", false }, { "code", "HWP_MODIFIED" },
                        { "error", "\uD55C\uAE00\uC5D0 \uC800\uC7A5\uD558\uC9C0 \uC54A\uC740 \uC218\uC815\uC774 \uC788\uC2B5\uB2C8\uB2E4. \uD55C\uAE00\uC5D0\uC11C \uC800\uC7A5\uD55C \uB4A4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694." }
                    };

                bool skipBackup = string.Equals(Opt(opts, "skip-backup"), "true", StringComparison.OrdinalIgnoreCase);
                string backupPath = string.IsNullOrEmpty(backupDir) ? "" : BackupDocument(hwp, info, backupDir, skipBackup, false);
                string hashBefore = ComputeTextHash(hwp);
                string expectedHwnd = Opt(opts, "hwnd");
                string knownHash = Opt(opts, "expected-text-hash");
                if (expectedHwnd.Length > 0 && knownHash.Length > 0 && hashBefore != knownHash && Convert.ToString(SafeHwnd(hwp)) != expectedHwnd)
                {
                    // 저장하지 않고 닫았다 다시 연 문서에는 앞서 반영한 내용이 없을 수 있다
                    return new Dictionary<string, object>
                    {
                        { "ok", false },
                        { "code", "HWP_REOPENED" },
                        { "error", "\uBB38\uC11C\uB97C \uB2EB\uC558\uB2E4 \uB2E4\uC2DC \uC5F0 \uB4A4 \uB0B4\uC6A9\uC774 \uB2EC\uB77C\uC838, \uC55E\uC11C \uBC18\uC601\uD55C \uC218\uC815\uC774 \uB0A8\uC544 \uC788\uB294\uC9C0 \uD655\uC778\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. [\uB2E4\uC2DC \uBD88\uB7EC\uC624\uAE30] \uD6C4 \uBC18\uC601\uD574 \uC8FC\uC138\uC694." }
                    };
                }
                string formatBefore = ComputeFormatHash(hwp, docPath);

                object origList = 0, origPara = 0, origPos = 0;
                bool hasOrigPos = false;
                try
                {
                    var p = hwp.GetPos();
                    if (p != null) { origList = p[0]; origPara = p[1]; origPos = p[2]; hasOrigPos = true; }
                }
                catch { }

                long topHwndVal = SafeHwnd(hwp);
                IntPtr topPtr = topHwndVal != 0 ? new IntPtr(topHwndVal) : IntPtr.Zero;
                List<IntPtr> frozenChildren = FreezeChildRedraw(topPtr);

                var results = new List<Dictionary<string, object>>();
                int appliedCount = 0;
                int failedCount = 0;
                bool hasLastApplied = false;
                int lastL = 0, lastP = 0, lastPos = 0;
                string lastReplaced = "";
                Dictionary<string, List<int[]>> index = null;

                try
                {
                    index = IndexEntries(hwp, rawList);
                    foreach (object rawObj in rawList)
                    {
                        var entry = rawObj as Dictionary<string, object>;
                        string pFind = GetObjStr(entry, "find");
                        string pReplace = GetObjStr(entry, "replace");
                        string reason = "";
                        if (pFind.Length == 0) reason = "invalid";
                        else if (IsPastDeadline(opts)) reason = "deadline";
                        else if (!SelectEntry(hwp, entry, pFind, pReplace, opts, ref index)) reason = "not-found";
                        else
                        {
                            int sL, sP, sPos, eL, eP, ePos, selMode;
                            TryGetSelectionRange(hwp, out sL, out sP, out sPos, out eL, out eP, out ePos, out selMode);

                            ReplaceSelectedText(hwp, pFind, pReplace);
                            appliedCount++;
                            hasLastApplied = true;
                            lastL = sL; lastP = sP; lastPos = sPos;
                            lastReplaced = pReplace;
                        }
                        if (reason.Length > 0) failedCount++;
                        results.Add(new Dictionary<string, object> { { "ok", reason.Length == 0 }, { "reason", reason } });
                    }

                    if (appliedCount == 0 && hasOrigPos)
                    {
                        try { hwp.Run("Cancel"); } catch { }
                        GoTo(hwp, origList, origPara, origPos);
                    }
                }
                finally
                {
                    if (frozenChildren != null)
                    {
                        foreach (IntPtr child in frozenChildren)
                        {
                            try { SendMessage(child, WM_SETREDRAW, new IntPtr(1), IntPtr.Zero); } catch { }
                        }
                    }
                    if (hasLastApplied)
                    {
                        try { hwp.Run("Cancel"); } catch { }
                        GoTo(hwp, lastL, lastP, lastPos);
                        if (!string.IsNullOrEmpty(lastReplaced))
                        {
                            try { ExecRepeatFind(hwp, lastReplaced, 0); } catch { }
                        }
                    }
                    if (topPtr != IntPtr.Zero)
                    {
                        try
                        {
                            RedrawWindow(topPtr, IntPtr.Zero, IntPtr.Zero, RDW_INVALIDATE | RDW_ERASE | RDW_FRAME | RDW_ALLCHILDREN | RDW_UPDATENOW);
                        }
                        catch { }
                    }
                }

                if (appliedCount > 0 && topPtr != IntPtr.Zero)
                {
                    if (IsIconic(topPtr)) ShowWindow(topPtr, SW_RESTORE);
                    SetForegroundWindow(topPtr);
                }

                bool saved = false;
                if (saveAfter && appliedCount > 0 && failedCount == 0)
                {
                    try { saved = Convert.ToBoolean(hwp.Save(true)); } catch { }
                }

                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "saved", saved },
                    { "mode", "patch-text" },
                    { "backupPath", backupPath },
                    { "appliedPath", docPath },
                    { "appliedCount", appliedCount },
                    { "results", results },
                    { "hwnd", topHwndVal },
                    { "hashBefore", hashBefore },
                    { "formatBefore", formatBefore },
                    { "formatHash", appliedCount == 0 ? formatBefore : ComputeFormatHash(hwp, docPath) },
                    { "textHash", appliedCount == 0 ? hashBefore : ComputeTextHash(hwp) },
                    { "failedCount", failedCount },
                    { "located", hasLastApplied }
                };
            }
            finally
            {
                ReleaseRotList(allItems);
            }
        }

        /// 찾을 문단 글 -> 그 글을 가진 문단들의 (리스트, 문단 번호). 문서 순서대로 담고 메모는 뺀다.
        /// 칸마다 커서를 옮겨 읽으면 표가 많은 문서에서 1분이 넘게 걸리므로, 글은 한 번에 훑고 찾는 글일 때만 자리를 묻는다
        private static void IndexParagraphs(dynamic hwp, IEnumerable<string> wanted, Dictionary<string, List<int[]>> index)
        {
            foreach (string key in wanted) if (key.Length > 0 && !index.ContainsKey(key)) index[key] = new List<int[]>();
            string all = string.Join("\n", index.Keys);
            var memoLists = new Dictionary<int, bool>();
            var texts = new Dictionary<string, StringBuilder>(StringComparer.Ordinal);
            var order = new List<int[]>();
            try { hwp.Run("Cancel"); } catch { }
            try
            {
                if (!Convert.ToBoolean(hwp.InitScan(7, 0x0077, 0, 0, 0, 0))) return;
                for (int n = 0; n < 500000; n++)
                {
                    string raw = "";
                    int state = Convert.ToInt32(hwp.GetText(out raw));
                    if (state <= 1 || state > 100) break;
                    // 안에 메모나 개체가 든 문단은 글이 여러 조각으로 나뉘어 온다
                    string piece = CompactForCompare(raw);
                    if (piece.Length == 0 || all.IndexOf(piece, StringComparison.Ordinal) < 0) continue;
                    int l, p, at;
                    hwp.MovePos(201, 0, 0);
                    GetCaretPos(hwp, out l, out p, out at);
                    if (IsMemoList(hwp, l, memoLists)) continue;
                    StringBuilder text;
                    if (!texts.TryGetValue(l + "/" + p, out text))
                    {
                        texts[l + "/" + p] = text = new StringBuilder();
                        order.Add(new[] { l, p });
                    }
                    text.Append(piece);
                }
            }
            catch { }
            finally { try { hwp.ReleaseScan(); } catch { } }

            foreach (string key in new List<string>(index.Keys)) index[key].Clear();
            foreach (int[] place in order)
            {
                List<int[]> places;
                if (index.TryGetValue(texts[place[0] + "/" + place[1]].ToString(), out places)) places.Add(place);
            }
        }

        /// 한꺼번에 처리할 것들의 문단 자리를 한 번에 찾아 둔다. 본문 문단은 번호를 이미 안다
        private static Dictionary<string, List<int[]>> IndexEntries(dynamic hwp, object[] entries)
        {
            var wanted = new List<string>();
            foreach (object raw in entries)
            {
                var entry = raw as Dictionary<string, object>;
                if (GetObjInt(entry, "bodyPara", -1) < 0 && GetObjStr(entry, "place").Length == 0) wanted.Add(GetObjStr(entry, "paraKey"));
            }
            var index = new Dictionary<string, List<int[]>>(StringComparer.Ordinal);
            if (wanted.Count > 0) IndexParagraphs(hwp, wanted, index);
            return index;
        }

        private static string RangeText(dynamic hwp, int list, int para, int from, int to)
        {
            return to > from && SelectRange(hwp, list, para, from, to) ? DecodeEntities(GetSelectedTextTrimmed(hwp)) : "";
        }

        // 고정폭 빈칸. 한글은 자리는 한 칸으로 세면서 글로 내보낼 때는 뺀다
        private const char FixedSpace = '\u2007';

        /// 문단 안 글자 순번(offset)으로 find 를 선택한다. 메모·개체는 글자 없이 자리만 차지하므로 모자란 만큼 뒤로 옮겨 가며 맞춘다.
        /// hidden = 그 앞에 있는 고정폭 빈칸의 수
        private static bool SelectByOffset(dynamic hwp, int list, int para, int offset, int hidden, int numberLen, string find)
        {
            int from = offset;
            string shown = find.Replace(FixedSpace.ToString(), "");
            if (shown.Length == 0) return false;
            for (int i = 0; i < 40 && offset > 0; i++)
            {
                string text = RangeText(hwp, list, para, 0, from);
                if (text.Length == 0) { from++; continue; }
                int lack = offset - hidden - (text.Length - numberLen);
                if (lack == 0) break;
                if (lack < 0) return false;
                from += lack;
            }
            // 메모·개체와 고정폭 빈칸이 함께 앞에 있으면 빈칸이 앞쪽 것인지 찾을 글의 것인지 가릴 수 없다
            if (hidden > 0 && from != offset) return false;
            int to = from + find.Length;
            for (int i = 0; i < 40; i++)
            {
                string text = RangeText(hwp, list, para, from, to);
                if (offset == 0 && numberLen > 0 && text.Length > numberLen) text = text.Substring(numberLen);
                if (MatchesExpectedPatchSelection(text, shown, "")) return true;
                int lack = shown.Length - text.Length;
                if (text.Length == 0) lack = 1;
                if (lack <= 0) return false;
                to += lack;
            }
            return false;
        }

        /// 자리로 찾지 못한 것만 한글의 찾기로 찾는다. 오래 걸리므로 모두 합쳐 8초까지만 쓴다
        private static bool FindMarkTarget(dynamic hwp, Dictionary<string, object> entry, string find, System.Diagnostics.Stopwatch spent)
        {
            if (spent.ElapsedMilliseconds > 8000) return false;
            spent.Start();
            try { return SelectPatchTarget(hwp, entry, find, ""); }
            finally { spent.Stop(); }
        }

        /// 형광펜 자리를 문단의 자리로 바로 선택한다. 한글의 찾기는 메모를 한 번 훑고 나면 같은 문서에서 계속 헛돌아 쓰지 않는다
        private static bool SelectMarkTarget(dynamic hwp, Dictionary<string, object> entry, string find, Dictionary<string, string> opts, ref Dictionary<string, List<int[]>> index)
        {
            string para = GetObjStr(entry, "para");
            int list = 0, number = GetObjInt(entry, "bodyPara", -1);
            if (para.Length == 0) return false;
            if (number < 0)
            {
                // 칠할 때 적어 둔 자리에 같은 글이 있으면 문서를 훑지 않는다
                string[] place = GetObjStr(entry, "place").Split('/');
                int placeList, placePara;
                if (place.Length == 2 && int.TryParse(place[0], out placeList) && int.TryParse(place[1], out placePara)
                    && SelectInParagraph(hwp, entry, find, para, placeList, placePara)) return true;
                // paraKey = 이번에 고치기 전의 문단 글. para 는 같은 문단의 앞선 수정까지 들어간 글이다
                string key = GetObjStr(entry, "paraKey");
                if (index == null) index = new Dictionary<string, List<int[]>>(StringComparer.Ordinal);
                if (key.Length > 0 && !index.ContainsKey(key)) IndexParagraphs(hwp, new[] { key }, index);
                List<int[]> places;
                int nth = GetObjInt(entry, "paraNth", 1);
                // 같은 글이 든 문단의 수가 다르면 몇 번째인지 믿을 수 없다
                if (!index.TryGetValue(key, out places) || places.Count != GetObjInt(entry, "paraTotal", 1) || nth > places.Count) return false;
                list = places[nth - 1][0];
                number = places[nth - 1][1];
            }
            return SelectInParagraph(hwp, entry, find, para, list, number);
        }

        /// 표시할 자리를 가리는 열쇠. 형광펜과 메모가 같은 곳이면 한 번만 찾는다
        private static string SpotKey(Dictionary<string, object> entry)
        {
            return string.Join("\n", new[] { "bodyPara", "paraKey", "paraNth", "para", "offset", "place", "occurrence", "find" }.Select(k => GetObjStr(entry, k)));
        }

        private static bool SelectInParagraph(dynamic hwp, Dictionary<string, object> entry, string find, string para, int list, int number)
        {
            string text = GetParagraphTextAt(hwp, list, number).Replace("\r", "").TrimEnd('\n');
            string compact = CompactForCompare(text);
            if (!compact.EndsWith(para, StringComparison.Ordinal)) return false;
            // 자동 번호가 있는 문단은 글 앞에 번호가 덧붙어 나온다
            int numberLen = compact.Length == para.Length ? 0 : text.Length - GetObjInt(entry, "paraLength", text.Length);
            return numberLen >= 0 && SelectByOffset(hwp, list, number, GetObjInt(entry, "offset", 0), GetObjInt(entry, "offsetHidden", 0), numberLen, find);
        }

        /// at(리스트, 문단, 시작, 끝)의 글에 메모를 단다. 선택이 어긋났거나 메모 안으로 들어가지 못하면 아무것도 넣지 않는다.
        /// expected = 표 칸이면 그 자리에 있어야 할 글. 본문 문단은 번호가 밀리지 않아 다시 읽지 않는다
        private static bool InsertMemo(dynamic hwp, int[] at, string expected, string memo)
        {
            if (at[0] != 0 && RangeText(hwp, at[0], at[1], at[2], at[3]) != expected) return false;
            if (!SelectRange(hwp, at[0], at[1], at[2], at[3])) return false;
            if (!Convert.ToBoolean(hwp.HAction.Run("InsertFieldMemo"))) return false;
            try
            {
                int l, p, pos;
                GetCaretPos(hwp, out l, out p, out pos);
                if (!IsMemoList(hwp, l, new Dictionary<int, bool>())) return false;
                InsertPlainText(hwp, memo.Replace("\n", "\r\n")); // 줄마다 넣으면 그때마다 화면을 다시 그려 몇 배 느리다
                return true;
            }
            finally { try { hwp.Run("CloseEx"); } catch { } }
        }

        /// 이 자리에 달린 메모의 글(공백 없음)이 wanted 가운데 하나와 똑같으면 그 글을, 아니면 빈 문자열을 돌려준다.
        /// 메모 끝에 사용자가 덧붙인 글이 있으면 같은 메모로 보지 않는다
        private static string MatchMemoAt(dynamic hwp, object anchor, ICollection<string> wanted)
        {
            hwp.SetPosBySet(anchor);
            string text = "", hit = "";
            try
            {
                if (!Convert.ToBoolean(hwp.InitScan(7, 0x0003, 0, 0, 0, 0))) return "";
                for (int n = 0; n < 200; n++)
                {
                    string raw = "";
                    int state = Convert.ToInt32(hwp.GetText(out raw));
                    if (hit.Length > 0) return state == 5 || state <= 1 || state > 100 ? hit : "";
                    if (state <= 1 || state > 100) return "";
                    text += CompactForCompare(raw);
                    if (text.Length == 0) continue;
                    if (wanted.Contains(text)) { hit = text; continue; }
                    bool possible = false;
                    foreach (string w in wanted) if (w.StartsWith(text, StringComparison.Ordinal)) { possible = true; break; }
                    if (!possible) return "";
                }
                return "";
            }
            finally { try { hwp.ReleaseScan(); } catch { } }
        }

        /// 글이 똑같은 메모를 찾아 지운다. 지운 메모의 글을 돌려준다
        private static List<string> DeleteMemos(dynamic hwp, List<string> wanted, Dictionary<string, string> opts)
        {
            var left = new List<string>(wanted);
            var found = new List<object>();
            var deleted = new List<string>();
            try { hwp.Run("Cancel"); } catch { }
            object ctrl = hwp.HeadCtrl;
            while (ctrl != null && left.Count > 0 && !IsPastDeadline(opts))
            {
                string text = "";
                if (Convert.ToString(((dynamic)ctrl).CtrlID) == "%%me")
                    text = MatchMemoAt(hwp, ((dynamic)ctrl).GetAnchorPos(0), left);
                object next = ((dynamic)ctrl).Next;
                if (text.Length > 0) { found.Add(ctrl); left.Remove(text); deleted.Add(text); }
                else ReleaseCom(ctrl);
                ctrl = next;
            }
            ReleaseCom(ctrl);
            for (int i = found.Count - 1; i >= 0; i--)
            {
                bool ok = false;
                try { ok = Convert.ToBoolean(hwp.DeleteCtrl(found[i])); } catch { }
                if (!ok) deleted.RemoveAt(i);
                ReleaseCom(found[i]);
            }
            return deleted;
        }

        /// 고친 곳에 형광펜을 칠하고 메모를 달거나(erase=false) 지운다. 글은 바꾸지 않고, 위치를 정확히 확인한 곳만 손댄다.
        /// memo 가 있는 항목은 메모만, 없는 항목은 형광펜만 다룬다
        private static Dictionary<string, object> CmdMark(Dictionary<string, string> opts)
        {
            var rawList = NewJson().Deserialize<object[]>(Opt(opts, "marks") ?? "");
            if (rawList == null || rawList.Length == 0) throw new ArgumentException("--marks <json>");
            bool erase = string.Equals(Opt(opts, "erase"), "true", StringComparison.OrdinalIgnoreCase);
            int rgb = Convert.ToInt32((Opt(opts, "color") ?? "").TrimStart('#'), 16);

            List<RotHwp> allItems = null;
            try
            {
                var item = SelectInstance(opts, out allItems);
                dynamic hwp = item.Hwp;
                var info = DescribeInstance(item);
                VerifyDocumentIdentity(opts, info);
                EnsureEditable(hwp);
                string docPath = Convert.ToString(info["docPath"]);
                string formatBefore = ComputeFormatHash(hwp, docPath);

                object origList = 0, origPara = 0, origPos = 0;
                bool hasOrigPos = false;
                try
                {
                    var p = hwp.GetPos();
                    if (p != null) { origList = p[0]; origPara = p[1]; origPos = p[2]; hasOrigPos = true; }
                }
                catch { }

                long topHwndVal = SafeHwnd(hwp);
                IntPtr topPtr = topHwndVal != 0 ? new IntPtr(topHwndVal) : IntPtr.Zero;
                List<IntPtr> frozenChildren = FreezeChildRedraw(topPtr);
                var results = new List<Dictionary<string, object>>();
                var fallback = new System.Diagnostics.Stopwatch();
                bool hasMemo = false;
                foreach (object raw in rawList) if (GetObjStr(raw as Dictionary<string, object>, "memo").Length > 0) hasMemo = true;
                // 메모를 달거나 지우면 본문 텍스트 지문도 바뀐다
                string hashBefore = hasMemo ? ComputeTextHash(hwp) : "";
                var memos = new List<Tuple<int, int[], string, string>>();
                var spots = new Dictionary<string, Tuple<int[], string>>();
                try
                {
                    Dictionary<string, List<int[]>> index = IndexEntries(hwp, rawList);
                    foreach (object rawObj in rawList)
                    {
                        var entry = rawObj as Dictionary<string, object>;
                        string find = GetObjStr(entry, "find"), memo = GetObjStr(entry, "memo");
                        string reason = "", place = "";
                        try
                        {
                            if (erase && memo.Length > 0) reason = "not-found"; // 아래에서 메모의 글로 찾아 지운다
                            else if (find.Length == 0) reason = "invalid";
                            else if (IsPastDeadline(opts)) reason = "deadline";
                            else if (memo.Length > 0 && spots.ContainsKey(SpotKey(entry)))
                                memos.Add(Tuple.Create(results.Count, spots[SpotKey(entry)].Item1, spots[SpotKey(entry)].Item2, memo));
                            else if (!SelectMarkTarget(hwp, entry, find, opts, ref index) && !FindMarkTarget(hwp, entry, find, fallback)) reason = "not-found";
                            else if (erase)
                            {
                                if (!Convert.ToBoolean(hwp.HAction.Run("MarkPenDelete"))) reason = "rejected";
                            }
                            else if (memo.Length > 0)
                            {
                                int aL, aP, aPos, bL, bP, bPos, aMode;
                                if (!TryGetSelectionRange(hwp, out aL, out aP, out aPos, out bL, out bP, out bPos, out aMode) || aL != bL || aP != bP) reason = "not-found";
                                else
                                {
                                    var at = new[] { aL, aP, aPos, bPos };
                                    memos.Add(Tuple.Create(results.Count, at, aL == 0 ? "" : (string)RangeText(hwp, aL, aP, aPos, bPos), memo));
                                }
                            }
                            else
                            {
                                dynamic act = hwp.HAction;
                                dynamic pset = hwp.HParameterSet.HMarkpenShape;
                                act.GetDefault("MarkPenShape", pset.HSet);
                                pset.Color = hwp.RGBColor((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
                                int mL, mP, mPos, nL, nP, nPos, mMode;
                                if (TryGetSelectionRange(hwp, out mL, out mP, out mPos, out nL, out nP, out nPos, out mMode)) place = mL + "/" + mP;
                                string shown = hasMemo && mL > 0 ? DecodeEntities(GetSelectedTextTrimmed(hwp)) : "";
                                if (!Convert.ToBoolean(act.Execute("MarkPenShape", pset.HSet))) reason = "rejected";
                                if (hasMemo && place.Length > 0 && mL == nL && mP == nP)
                                    spots[SpotKey(entry)] = Tuple.Create(new[] { mL, mP, mPos, nPos }, shown);
                            }
                        }
                        catch (Exception ex) { reason = ex.Message; }
                        results.Add(new Dictionary<string, object> { { "ok", reason.Length == 0 }, { "reason", reason }, { "place", place } });
                    }
                    // 메모를 달면 그 뒤에 있는 표 칸의 번호가 밀린다. 자리를 모두 찾아 둔 뒤 문서 뒤쪽부터 단다
                    memos.Sort((a, b) =>
                    {
                        for (int i = 0; i < 3; i++) if (a.Item2[i] != b.Item2[i]) return b.Item2[i].CompareTo(a.Item2[i]);
                        return b.Item1.CompareTo(a.Item1);
                    });
                    foreach (var m in memos)
                    {
                        string reason = "";
                        try
                        {
                            if (IsPastDeadline(opts)) reason = "deadline";
                            else if (!InsertMemo(hwp, m.Item2, m.Item3, m.Item4)) reason = "rejected";
                        }
                        catch (Exception ex) { reason = ex.Message; }
                        results[m.Item1]["ok"] = reason.Length == 0;
                        results[m.Item1]["reason"] = reason;
                    }
                    if (erase && hasMemo)
                    {
                        var wanted = new List<string>();
                        foreach (object raw in rawList)
                        {
                            string text = CompactForCompare(GetObjStr(raw as Dictionary<string, object>, "memo"));
                            if (text.Length > 0) wanted.Add(text);
                        }
                        List<string> deleted = DeleteMemos(hwp, wanted, opts);
                        for (int i = 0; i < rawList.Length; i++)
                        {
                            string text = CompactForCompare(GetObjStr(rawList[i] as Dictionary<string, object>, "memo"));
                            if (text.Length == 0 || !deleted.Remove(text)) continue;
                            results[i]["ok"] = true;
                            results[i]["reason"] = "";
                        }
                    }
                }
                finally
                {
                    try { hwp.Run("Cancel"); } catch { }
                    if (hasOrigPos)
                    {
                        GoTo(hwp, origList, origPara, origPos);
                    }
                    if (frozenChildren != null)
                    {
                        foreach (IntPtr child in frozenChildren)
                        {
                            try { SendMessage(child, WM_SETREDRAW, new IntPtr(1), IntPtr.Zero); } catch { }
                        }
                    }
                    if (topPtr != IntPtr.Zero)
                    {
                        try { RedrawWindow(topPtr, IntPtr.Zero, IntPtr.Zero, RDW_INVALIDATE | RDW_ERASE | RDW_FRAME | RDW_ALLCHILDREN | RDW_UPDATENOW); } catch { }
                    }
                }
                // 칠하면서 바뀐 것을 다음 반영 때 사용자가 고친 것으로 오해하지 않게 새 지문을 돌려준다
                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "hashBefore", hashBefore },
                    { "textHash", hasMemo ? ComputeTextHash(hwp) : "" },
                    { "results", results },
                    { "formatBefore", formatBefore },
                    { "formatHash", formatBefore.Length == 0 ? "" : ComputeFormatHash(hwp, docPath) }
                };
            }
            finally
            {
                ReleaseRotList(allItems);
            }
        }

        private static Dictionary<string, object> CmdLocate(Dictionary<string, string> opts)
        {
            string needle = opts.ContainsKey("text") ? (opts["text"] ?? "").Trim() : "";
            string context = opts.ContainsKey("context") ? (opts["context"] ?? "").Trim() : "";
            string anchor = opts.ContainsKey("anchor") ? (opts["anchor"] ?? "").Trim() : "";
            string hop1 = opts.ContainsKey("hop1") ? (opts["hop1"] ?? "").Trim() : "";
            string hop2 = opts.ContainsKey("hop2") ? (opts["hop2"] ?? "").Trim() : "";
            bool exactCell = opts.ContainsKey("exact-cell") && string.Equals(opts["exact-cell"], "true", StringComparison.OrdinalIgnoreCase);
            if (string.IsNullOrEmpty(needle) && string.IsNullOrEmpty(context) && string.IsNullOrEmpty(anchor) && string.IsNullOrEmpty(hop1) && string.IsNullOrEmpty(hop2))
                throw new ArgumentException("--text <snippet> \uC635\uC158\uC774 \uD544\uC694\uD569\uB2C8\uB2E4.");

            int occurrence = 1;
            int contextOccurrence = 1;
            int inContextOccurrence = 1;
            int anchorOccurrence = 1;
            int hop1Occurrence = 1;
            int hop2Occurrence = 1;
            int hop2DocOccurrence = 1;
            int afterHopsOccurrence = 1;
            int afterHop1Occurrence = 1;
            if (opts.ContainsKey("occurrence")) int.TryParse(opts["occurrence"], out occurrence);
            if (opts.ContainsKey("context-occurrence")) int.TryParse(opts["context-occurrence"], out contextOccurrence);
            if (opts.ContainsKey("in-context-occurrence")) int.TryParse(opts["in-context-occurrence"], out inContextOccurrence);
            if (opts.ContainsKey("anchor-occurrence")) int.TryParse(opts["anchor-occurrence"], out anchorOccurrence);
            if (opts.ContainsKey("hop1-occurrence")) int.TryParse(opts["hop1-occurrence"], out hop1Occurrence);
            if (opts.ContainsKey("hop2-occurrence")) int.TryParse(opts["hop2-occurrence"], out hop2Occurrence);
            if (opts.ContainsKey("hop2-doc-occurrence")) int.TryParse(opts["hop2-doc-occurrence"], out hop2DocOccurrence);
            if (opts.ContainsKey("after-hops-occurrence")) int.TryParse(opts["after-hops-occurrence"], out afterHopsOccurrence);
            if (opts.ContainsKey("after-hop1-occurrence")) int.TryParse(opts["after-hop1-occurrence"], out afterHop1Occurrence);

            List<RotHwp> allItems = null;
            try
            {
                var item = SelectInstance(opts, out allItems);
                dynamic hwp = item.Hwp;

                string matchedNeedle;
                bool found = LocateInHwp(
                    hwp, needle, context, anchor,
                    occurrence, contextOccurrence, inContextOccurrence, anchorOccurrence,
                    hop1, hop1Occurrence, hop2, hop2Occurrence, hop2DocOccurrence,
                    afterHopsOccurrence, afterHop1Occurrence, exactCell,
                    true, out matchedNeedle
                );

                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "found", found },
                    { "needle", matchedNeedle }
                };
            }
            finally
            {
                ReleaseRotList(allItems);
            }
        }

        private static Dictionary<string, object> CmdSelection(Dictionary<string, string> opts)
        {
            List<RotHwp> allItems = null;
            try
            {
                var item = SelectInstance(opts, out allItems);
                dynamic hwp = item.Hwp;
                TryRegisterSecurityModule(hwp);

                int sList, sPara, sPos, eList, ePara, ePos, selMode;
                bool hasSel = TryGetSelectionRange(hwp, out sList, out sPara, out sPos, out eList, out ePara, out ePos, out selMode);
                string text = "";

                if (hasSel)
                {
                    try
                    {
                        var raw = ExportText(hwp, "TEXT", "saveblock");
                        text = raw == null ? "" : Convert.ToString(raw);
                    }
                    catch
                    {
                        text = "";
                    }
                }

                text = (text ?? "").Replace("\r\n", "\n").Replace("\r", "\n");
                if (text.EndsWith("\n")) text = text.TrimEnd('\n');

                bool valid = hasSel && !string.IsNullOrWhiteSpace(text);
                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "hasSelection", valid },
                    { "selectionMode", selMode },
                    { "text", valid ? text : "" },
                    { "start", new Dictionary<string, object> { { "list", sList }, { "para", sPara }, { "pos", sPos } } },
                    { "end", new Dictionary<string, object> { { "list", eList }, { "para", ePara }, { "pos", ePos } } },
                    { "instance", DescribeInstance(item) }
                };
            }
            finally
            {
                ReleaseRotList(allItems);
            }
        }

        private static Dictionary<string, object> CmdRegisterModule(Dictionary<string, string> opts)
        {
            if (!opts.ContainsKey("dll") || string.IsNullOrWhiteSpace(opts["dll"]))
                throw new ArgumentException("--dll <dllPath> \uC635\uC158\uC774 \uD544\uC694\uD569\uB2C8\uB2E4.");

            string dllPath = Path.GetFullPath(opts["dll"]);
            if (!File.Exists(dllPath))
                throw new FileNotFoundException("\uBCF4\uC548 \uBAA8\uB4C8 DLL\uC744 \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.", dllPath);

            string name = opts.ContainsKey("name") ? opts["name"] : "HwpAiSidebarFilePathCheck";
            foreach (var view in new[] { RegistryView.Registry32, RegistryView.Registry64 })
            {
                using (var baseKey = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, view))
                using (var key = baseKey.CreateSubKey(@"Software\HNC\HwpAutomation\Modules"))
                {
                    key.SetValue(name, dllPath, RegistryValueKind.String);
                }
            }

            return new Dictionary<string, object>
            {
                { "ok", true },
                { "name", name },
                { "dllPath", dllPath }
            };
        }
    }
}
'@

Add-Type -TypeDefinition $cs -ReferencedAssemblies @('Microsoft.CSharp', 'System.Core', 'System.Web.Extensions')

if ($CliArgs -and $CliArgs.Length -gt 0 -and $CliArgs[0] -ne '--stdio') {
  $cmd = $CliArgs[0]
  $dict = New-Object 'System.Collections.Generic.Dictionary[string,string]' ([System.StringComparer]::OrdinalIgnoreCase)
  for ($i = 1; $i -lt $CliArgs.Length; $i++) {
    $a = $CliArgs[$i]
    if (-not $a.StartsWith('--')) { continue }
    $k = $a.Substring(2)
    if (($i + 1) -lt $CliArgs.Length -and -not $CliArgs[$i + 1].StartsWith('--')) {
      $i++
      $dict[$k] = $CliArgs[$i]
    } else {
      $dict[$k] = 'true'
    }
  }
  [Console]::Out.WriteLine([HwpAiSidebar.HwpBridgeWorker]::RunCommandJson($cmd, $dict))
  exit 0
}

[HwpAiSidebar.HwpBridgeWorker]::RunStdioLoop()
