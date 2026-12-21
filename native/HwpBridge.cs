using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace HwpAiSidebar
{
    internal static class HwpBridge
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

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        private const int SW_RESTORE = 9;

        private sealed class RotHwp
        {
            public int Index;
            public string Moniker;
            public dynamic Hwp;
        }

        [STAThread]
        private static int Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            Console.InputEncoding = Encoding.UTF8;

            var json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
            try
            {
                if (args.Length == 0)
                {
                    WriteJson(json, new Dictionary<string, object>
                    {
                        { "ok", false },
                        { "error", "Usage: hwp-bridge.exe <status|snapshot|apply|locate|register-module> [options]" }
                    });
                    return 1;
                }

                string cmd = args[0].ToLowerInvariant();
                var opts = ParseArgs(args, 1);

                switch (cmd)
                {
                    case "status":
                        WriteJson(json, CmdStatus());
                        return 0;
                    case "snapshot":
                        WriteJson(json, CmdSnapshot(opts));
                        return 0;
                    case "apply":
                        WriteJson(json, CmdApply(opts));
                        return 0;
                    case "locate":
                        WriteJson(json, CmdLocate(opts));
                        return 0;
                    case "register-module":
                        WriteJson(json, CmdRegisterModule(opts));
                        return 0;
                    default:
                        WriteJson(json, new Dictionary<string, object>
                        {
                            { "ok", false },
                            { "error", "Unknown command: " + cmd }
                        });
                        return 1;
                }
            }
            catch (Exception ex)
            {
                WriteJson(json, new Dictionary<string, object>
                {
                    { "ok", false },
                    { "error", ex.Message },
                    { "detail", ex.ToString() }
                });
                return 1;
            }
        }

        private static Dictionary<string, string> ParseArgs(string[] args, int start)
        {
            var dict = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            for (int i = start; i < args.Length; i++)
            {
                string a = args[i];
                if (!a.StartsWith("--")) continue;
                string key = a.Substring(2);
                if (i + 1 < args.Length && !args[i + 1].StartsWith("--"))
                {
                    dict[key] = args[++i];
                }
                else
                {
                    dict[key] = "true";
                }
            }
            return dict;
        }

        private static void WriteJson(JavaScriptSerializer json, object payload)
        {
            Console.WriteLine(json.Serialize(payload));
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

        private static List<RotHwp> EnumerateRunningHangul()
        {
            var result = new List<RotHwp>();
            IRunningObjectTable rot;
            if (GetRunningObjectTable(0, out rot) != 0 || rot == null) return result;

            IBindCtx bindCtx;
            if (CreateBindCtx(0, out bindCtx) != 0 || bindCtx == null) return result;

            IEnumMoniker enumMoniker;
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
                        object comObj;
                        rot.GetObject(monikers[0], out comObj);
                        if (comObj != null)
                        {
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
            }
            return result;
        }

        private static string SafeStr(Func<object> getter)
        {
            try
            {
                var v = getter();
                return v == null ? "" : Convert.ToString(v);
            }
            catch
            {
                return "";
            }
        }

        private static bool SafeBool(Func<object> getter)
        {
            try
            {
                var v = getter();
                return v != null && Convert.ToBoolean(v);
            }
            catch
            {
                return false;
            }
        }

        private static int SafeInt(Func<object> getter)
        {
            try
            {
                var v = getter();
                return v == null ? 0 : Convert.ToInt32(v);
            }
            catch
            {
                return 0;
            }
        }

        private static long SafeHwnd(dynamic hwp)
        {
            try
            {
                var win = hwp.XHwpWindows.Active_XHwpWindow;
                if (win != null) return Convert.ToInt64(win.WindowHandle);
            }
            catch { }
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

        private static Dictionary<string, object> DescribeInstance(RotHwp item)
        {
            dynamic hwp = item.Hwp;
            string docPath = "";
            string docFormat = "";
            bool isModified = false;

            try
            {
                dynamic doc = hwp.XHwpDocuments.Active_XHwpDocument;
                if (doc != null)
                {
                    docPath = SafeStr(() => doc.FullName);
                    if (string.IsNullOrEmpty(docPath)) docPath = SafeStr(() => doc.Path);
                    docFormat = SafeStr(() => doc.Format);
                    isModified = SafeBool(() => doc.Modified);
                }
            }
            catch { }

            if (string.IsNullOrEmpty(docPath)) docPath = SafeStr(() => hwp.Path);
            if (!isModified) isModified = SafeBool(() => hwp.IsModified);

            string docName = !string.IsNullOrEmpty(docPath) ? Path.GetFileName(docPath) : "제목 없음";
            long hwnd = SafeHwnd(hwp);
            string windowTitle = "";
            if (hwnd != 0)
            {
                var sb = new StringBuilder(512);
                GetWindowText(new IntPtr(hwnd), sb, sb.Capacity);
                windowTitle = sb.ToString();
            }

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
                { "isModified", isModified },
                { "pageCount", SafeInt(() => hwp.PageCount) }
            };
        }

        private static Dictionary<string, object> CmdStatus()
        {
            string modPath;
            string modName = FindSecurityModule(out modPath);
            var running = EnumerateRunningHangul();
            var list = new List<Dictionary<string, object>>();
            foreach (var item in running)
            {
                list.Add(DescribeInstance(item));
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

        private static RotHwp SelectInstance(Dictionary<string, string> opts)
        {
            var list = EnumerateRunningHangul();
            if (list.Count == 0)
                throw new InvalidOperationException("실행 중인 한컴오피스 한글 창을 찾지 못했습니다. 한글을 먼저 열고 권한(일반/관리자)이 같은지 확인해 주세요.");

            int idx = 0;
            if (opts.ContainsKey("index")) int.TryParse(opts["index"], out idx);
            if (idx < 0 || idx >= list.Count) idx = 0;
            return list[idx];
        }

        private static void ConvertHwpToHwpxHidden(string srcHwpPath, string outHwpxPath)
        {
            Type t = Type.GetTypeFromProgID("HWPFrame.HwpObject");
            if (t == null) throw new InvalidOperationException("HWPFrame.HwpObject가 등록되어 있지 않습니다.");
            dynamic bg = Activator.CreateInstance(t);
            try
            {
                TryRegisterSecurityModule(bg);
                try { bg.XHwpWindows.Item(0).Visible = false; } catch { }
                try { bg.SetMessageBoxMode(0x00011011); } catch { }
                bool opened = Convert.ToBoolean(bg.Open(srcHwpPath, "HWP", "forceopen:true;versionwarning:false"));
                if (!opened) throw new InvalidOperationException("백그라운드 한글이 .hwp 문서를 열지 못했습니다.");
                bool saved = Convert.ToBoolean(bg.SaveAs(outHwpxPath, "HWPX", ""));
                if (!saved || !File.Exists(outHwpxPath))
                    throw new InvalidOperationException("백그라운드 한글에서 HWPX 변환 저장에 실패했습니다.");
            }
            finally
            {
                try { bg.Clear(1); } catch { }
                try { bg.Quit(); } catch { }
            }
        }

        private static void SaveBlockAsHwpx(dynamic hwp, string outHwpxPath)
        {
            object list = 0, para = 0, pos = 0;
            bool hasPos = false;
            try
            {
                var p = hwp.GetPos();
                if (p != null)
                {
                    list = p[0];
                    para = p[1];
                    pos = p[2];
                    hasPos = true;
                }
            }
            catch { }

            hwp.Run("SelectAll");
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
                if (hasPos)
                {
                    try { hwp.SetPos(list, para, pos); } catch { }
                }
            }

            if (!File.Exists(outHwpxPath))
                throw new InvalidOperationException("블록 HWPX 내보내기에 실패했습니다. 보안 승인창이 열려 있다면 허용 후 다시 시도해 주세요.");
        }

        private static Dictionary<string, object> CmdSnapshot(Dictionary<string, string> opts)
        {
            if (!opts.ContainsKey("out") || string.IsNullOrWhiteSpace(opts["out"]))
                throw new ArgumentException("--out <hwpxPath> 옵션이 필요합니다.");

            string outPath = Path.GetFullPath(opts["out"]);
            Directory.CreateDirectory(Path.GetDirectoryName(outPath));
            if (File.Exists(outPath)) File.Delete(outPath);

            bool saveFirst = opts.ContainsKey("save-first") && opts["save-first"] == "true";

            var item = SelectInstance(opts);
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
                { "method", method },
                { "securityModuleRegistered", secOk },
                { "instance", info }
            };
        }

        private static Dictionary<string, object> CmdApply(Dictionary<string, string> opts)
        {
            if (!opts.ContainsKey("in") || string.IsNullOrWhiteSpace(opts["in"]))
                throw new ArgumentException("--in <hwpxPath> 옵션이 필요합니다.");

            string inPath = Path.GetFullPath(opts["in"]);
            if (!File.Exists(inPath))
                throw new FileNotFoundException("적용할 HWPX 파일을 찾을 수 없습니다.", inPath);

            string mode = opts.ContainsKey("mode") ? opts["mode"].ToLowerInvariant() : "replace";
            string backupDir = opts.ContainsKey("backup-dir")
                ? Path.GetFullPath(opts["backup-dir"])
                : Path.Combine(Path.GetDirectoryName(inPath), "backups");
            Directory.CreateDirectory(backupDir);

            var item = SelectInstance(opts);
            dynamic hwp = item.Hwp;
            TryRegisterSecurityModule(hwp);

            var info = DescribeInstance(item);
            string docPath = Convert.ToString(info["docPath"]);
            string docName = Convert.ToString(info["docName"]);
            string stem = Path.GetFileNameWithoutExtension(string.IsNullOrEmpty(docName) ? "document" : docName);
            string stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss");

            // 1) 항상 자동 백업 먼저 생성
            string backupPath = "";
            if (!string.IsNullOrEmpty(docPath) && File.Exists(docPath))
            {
                string ext = Path.GetExtension(docPath);
                backupPath = Path.Combine(backupDir, stem + "_backup_" + stamp + ext);
                File.Copy(docPath, backupPath, true);
            }
            else
            {
                backupPath = Path.Combine(backupDir, stem + "_backup_" + stamp + ".hwpx");
                try { SaveBlockAsHwpx(hwp, backupPath); } catch { backupPath = ""; }
            }

            string appliedPath = docPath;

            if (mode == "reload")
            {
                string ext = !string.IsNullOrEmpty(docPath) ? Path.GetExtension(docPath).ToLowerInvariant() : "";
                if (!string.IsNullOrEmpty(docPath) && ext == ".hwpx")
                {
                    // 한글이 파일 잠금을 잡고 있을 수 있으므로 먼저 비우고 덮어쓰기 후 다시 열기
                    hwp.Clear(1);
                    File.Copy(inPath, docPath, true);
                    hwp.Open(docPath, "HWPX", "forceopen:true;versionwarning:false");
                    appliedPath = docPath;
                }
                else
                {
                    string targetDir = !string.IsNullOrEmpty(docPath) ? Path.GetDirectoryName(docPath) : Path.GetDirectoryName(inPath);
                    string targetPath = Path.Combine(targetDir, stem + "_AI반영_" + stamp + ".hwpx");
                    File.Copy(inPath, targetPath, true);
                    hwp.Open(targetPath, "HWPX", "forceopen:true;versionwarning:false");
                    appliedPath = targetPath;
                }
            }
            else
            {
                // replace 모드: 현재 창과 원본 경로를 유지한 채 본문 전체 교체 (Ctrl+Z 복원 여지 보존)
                try { hwp.Run("Cancel"); } catch { }
                try { hwp.SetPos(0, 0, 0); } catch { }
                hwp.Run("SelectAll");
                hwp.Run("Delete");
                dynamic act = hwp.HAction;
                dynamic pset = hwp.HParameterSet.HInsertFile;
                act.GetDefault("InsertFile", pset.HSet);
                pset.filename = inPath;
                try { pset.KeepSection = 0; } catch { }
                try { pset.KeepCharshape = 1; } catch { }
                try { pset.KeepParashape = 1; } catch { }
                try { pset.KeepStyle = 1; } catch { }
                act.Execute("InsertFile", pset.HSet);
                try { hwp.Run("MoveDocBegin"); } catch { }
            }

            return new Dictionary<string, object>
            {
                { "ok", true },
                { "mode", mode },
                { "backupPath", backupPath },
                { "appliedPath", appliedPath }
            };
        }

        private static Dictionary<string, object> CmdLocate(Dictionary<string, string> opts)
        {
            if (!opts.ContainsKey("text") || string.IsNullOrWhiteSpace(opts["text"]))
                throw new ArgumentException("--text <snippet> 옵션이 필요합니다.");

            string needle = opts["text"].Trim();
            if (needle.Length > 80) needle = needle.Substring(0, 80);

            var item = SelectInstance(opts);
            dynamic hwp = item.Hwp;

            try { hwp.Run("MoveDocBegin"); } catch { }

            dynamic act = hwp.HAction;
            dynamic pset = hwp.HParameterSet.HFindReplace;
            act.GetDefault("RepeatFind", pset.HSet);
            pset.FindString = needle;
            try { pset.Direction = 2; } catch { }      // AllDoc
            try { pset.IgnoreMessage = 1; } catch { }
            try { pset.MatchCase = 0; } catch { }
            try { pset.WholeWordOnly = 0; } catch { }
            try { pset.SeveralWords = 0; } catch { }
            try { pset.FindType = 1; } catch { }

            bool found = false;
            try
            {
                found = Convert.ToBoolean(act.Execute("RepeatFind", pset.HSet));
            }
            catch
            {
                found = true;
            }

            long hwnd = SafeHwnd(hwp);
            if (hwnd != 0)
            {
                IntPtr ptr = new IntPtr(hwnd);
                if (IsIconic(ptr)) ShowWindow(ptr, SW_RESTORE);
                SetForegroundWindow(ptr);
            }

            return new Dictionary<string, object>
            {
                { "ok", true },
                { "found", found },
                { "needle", needle }
            };
        }

        private static Dictionary<string, object> CmdRegisterModule(Dictionary<string, string> opts)
        {
            if (!opts.ContainsKey("dll") || string.IsNullOrWhiteSpace(opts["dll"]))
                throw new ArgumentException("--dll <dllPath> 옵션이 필요합니다.");

            string dllPath = Path.GetFullPath(opts["dll"]);
            if (!File.Exists(dllPath))
                throw new FileNotFoundException("보안 모듈 DLL을 찾을 수 없습니다.", dllPath);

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
