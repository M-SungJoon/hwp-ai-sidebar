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

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        private const int SW_RESTORE = 9;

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
            switch (c)
            {
                case "status": return CmdStatus();
                case "snapshot": return CmdSnapshot(opts);
                case "apply": return CmdApply(opts);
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
                { "isModified", isModified },
                { "pageCount", SafeInt(() => hwp.PageCount) },
                { "hasSelection", hasSelection }
            };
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
                    list.Add(DescribeInstance(item));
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

            int idx = 0;
            if (opts.ContainsKey("index")) int.TryParse(opts["index"], out idx);
            if (idx < 0 || idx >= allItems.Count) idx = 0;
            return allItems[idx];
        }

        private static void ConvertHwpToHwpxHidden(string srcHwpPath, string outHwpxPath)
        {
            Type t = Type.GetTypeFromProgID("HWPFrame.HwpObject");
            if (t == null) throw new InvalidOperationException("HWPFrame.HwpObject\uAC00 \uB4F1\uB85D\uB418\uC5B4 \uC788\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.");
            dynamic bg = Activator.CreateInstance(t);
            try
            {
                TryRegisterSecurityModule(bg);
                try { bg.XHwpWindows.Item(0).Visible = false; } catch { }
                try { bg.SetMessageBoxMode(0x00011011); } catch { }
                bool opened = Convert.ToBoolean(bg.Open(srcHwpPath, "HWP", "forceopen:true;versionwarning:false"));
                if (!opened) throw new InvalidOperationException("\uBC31\uADF8\uB77C\uC6B4\uB4DC \uD55C\uAE00\uC774 .hwp \uBB38\uC11C\uB97C \uC5F4\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.");
                bool saved = Convert.ToBoolean(bg.SaveAs(outHwpxPath, "HWPX", ""));
                if (!saved || !File.Exists(outHwpxPath))
                    throw new InvalidOperationException("\uBC31\uADF8\uB77C\uC6B4\uB4DC \uD55C\uAE00\uC5D0\uC11C HWPX \uBCC0\uD658 \uC800\uC7A5\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4.");
            }
            finally
            {
                try { bg.Clear(1); } catch { }
                try { bg.Quit(); } catch { }
                ReleaseCom(bg);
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

                bool forceApply = opts.ContainsKey("force") && string.Equals(opts["force"], "true", StringComparison.OrdinalIgnoreCase);
                string expectedPath = opts.ContainsKey("expected-path") ? (opts["expected-path"] ?? "").Trim() : "";
                string expectedName = opts.ContainsKey("expected-name") ? (opts["expected-name"] ?? "").Trim() : "";
                if (!forceApply)
                {
                    if (!string.IsNullOrEmpty(expectedPath))
                    {
                        string normCur = string.IsNullOrEmpty(docPath) ? "" : Path.GetFullPath(docPath);
                        string normExp = Path.GetFullPath(expectedPath);
                        if (!string.Equals(normCur, normExp, StringComparison.OrdinalIgnoreCase))
                        {
                            throw new InvalidOperationException(
                                "\uD604\uC7AC \uC5F4\uB9B0 \uD55C\uAE00 \uBB38\uC11C(" + (string.IsNullOrEmpty(docName) ? "\uC81C\uBAA9 \uC5C6\uC74C" : docName) +
                                ")\uAC00 \uBD88\uB7EC\uC628 \uAC80\uD1A0 \uBB38\uC11C(" + (string.IsNullOrEmpty(expectedName) ? Path.GetFileName(expectedPath) : expectedName) +
                                ")\uC640 \uB2E4\uB985\uB2C8\uB2E4. \uC6D0\uB798 \uBB38\uC11C\uB97C \uD65C\uC131\uD654\uD55C \uB4A4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694."
                            );
                        }
                    }
                    else if (!string.IsNullOrEmpty(expectedName) && !string.Equals(docName, expectedName, StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidOperationException(
                            "\uD604\uC7AC \uC5F4\uB9B0 \uD55C\uAE00 \uBB38\uC11C(" + (string.IsNullOrEmpty(docName) ? "\uC81C\uBAA9 \uC5C6\uC74C" : docName) +
                            ")\uAC00 \uBD88\uB7EC\uC628 \uAC80\uD1A0 \uBB38\uC11C(" + expectedName +
                            ")\uC640 \uB2E4\uB985\uB2C8\uB2E4. \uC6D0\uB798 \uBB38\uC11C\uB97C \uD65C\uC131\uD654\uD55C \uB4A4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694."
                        );
                    }
                }

                string stem = Path.GetFileNameWithoutExtension(string.IsNullOrEmpty(docName) ? "document" : docName);
                string stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss");

                string backupPath = "";
                bool skipBackup = opts.ContainsKey("skip-backup") && string.Equals(opts["skip-backup"], "true", StringComparison.OrdinalIgnoreCase);
                if (!skipBackup)
                {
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
                }

                string appliedPath = docPath;

                if (mode == "reload")
                {
                    string ext = !string.IsNullOrEmpty(docPath) ? Path.GetExtension(docPath).ToLowerInvariant() : "";
                    if (!string.IsNullOrEmpty(docPath) && ext == ".hwpx")
                    {
                        hwp.Clear(1);
                        File.Copy(inPath, docPath, true);
                        bool reopened = Convert.ToBoolean(hwp.Open(docPath, "HWPX", "forceopen:true;versionwarning:false"));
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

        private static bool ExecRepeatFind(dynamic hwp, string searchText, int direction)
        {
            if (string.IsNullOrEmpty(searchText)) return false;
            try
            {
                dynamic act = hwp.HAction;
                dynamic pset = hwp.HParameterSet.HFindReplace;
                act.GetDefault("RepeatFind", pset.HSet);
                pset.FindString = searchText;
                try { pset.Direction = direction; } catch { }
                try { pset.IgnoreMessage = 1; } catch { }
                try { pset.MatchCase = 0; } catch { }
                try { pset.WholeWordOnly = 0; } catch { }
                try { pset.SeveralWords = 0; } catch { }
                try { pset.FindType = 1; } catch { }
                try { pset.FindRegExp = 0; } catch { }
                try { pset.AutoSpell = 0; } catch { }
                return Convert.ToBoolean(act.Execute("RepeatFind", pset.HSet));
            }
            catch
            {
                return false;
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
                var raw = hwp.GetTextFile("TEXT", "saveblock");
                return raw == null ? "" : Convert.ToString(raw);
            }
            catch
            {
                return "";
            }
        }

        private static bool FindNthForwardFrom(dynamic hwp, string searchText, int nth, bool fromDocBegin, bool exactCell, out int matchedSteps)
        {
            matchedSteps = 0;
            if (string.IsNullOrEmpty(searchText)) return false;
            int target = nth < 1 ? 1 : nth;
            string normSearch = exactCell ? NormalizeCellText(searchText) : "";

            if (fromDocBegin)
            {
                try { hwp.Run("Cancel"); } catch { }
                try { hwp.Run("MoveDocBegin"); } catch { }
            }

            int prevSL = -1, prevSP = -1, prevSPos = -1;
            int prevEL = -1, prevEP = -1, prevEPos = -1;
            var seenPositions = new HashSet<string>(StringComparer.Ordinal);
            bool anyMatched = false;
            int maxScans = exactCell ? Math.Max(80, target * 25) : target + 4;

            for (int scan = 1; scan <= maxScans; scan++)
            {
                bool ok = ExecRepeatFind(hwp, searchText, 0);
                if (!ok)
                {
                    // 첫 시도(문서 시작)에서 Direction=0으로 못 찾으면 Direction=2(전체) 폴백
                    if (scan == 1 && fromDocBegin)
                    {
                        ok = ExecRepeatFind(hwp, searchText, 2);
                    }
                    if (!ok) break;
                }

                int sL, sP, sPos, eL, eP, ePos, selMode;
                bool hasSel = TryGetSelectionRange(hwp, out sL, out sP, out sPos, out eL, out eP, out ePos, out selMode);

                // 같은 위치에서 제자리걸음한 경우 선택 끝으로 커서를 옮긴 뒤 한 번 더 앞으로 탐색
                if (scan > 1 && hasSel && sL == prevSL && sP == prevSP && sPos == prevSPos)
                {
                    try { hwp.Run("Cancel"); } catch { }
                    try { hwp.SetPos(prevEL, prevEP, prevEPos); } catch { }
                    if (!ExecRepeatFind(hwp, searchText, 0)) break;
                    hasSel = TryGetSelectionRange(hwp, out sL, out sP, out sPos, out eL, out eP, out ePos, out selMode);
                    if (hasSel && sL == prevSL && sP == prevSP && sPos == prevSPos) break;
                }

                if (hasSel)
                {
                    string posKey = sL + ":" + sP + ":" + sPos;
                    if (!seenPositions.Add(posKey)) break;
                    prevSL = sL; prevSP = sP; prevSPos = sPos;
                    prevEL = eL; prevEP = eP; prevEPos = ePos;
                }

                if (exactCell)
                {
                    bool isExact = false;
                    if (hasSel && sL == eL && sP == eP && sPos <= 4)
                    {
                        string cellText = NormalizeCellText(GetParagraphTextAt(hwp, sL, sP));
                        isExact = string.Equals(cellText, normSearch, StringComparison.OrdinalIgnoreCase);
                    }
                    if (!isExact)
                    {
                        if (hasSel)
                        {
                            try { hwp.Run("Cancel"); } catch { }
                            try { hwp.SetPos(eL, eP, ePos); } catch { }
                        }
                        continue;
                    }
                    // 정확한 셀 일치: 원래 대상 문구 범위를 다시 선택
                    if (hasSel)
                    {
                        try { hwp.Run("Cancel"); } catch { }
                        try { hwp.SetPos(sL, sP, sPos); } catch { }
                        ExecRepeatFind(hwp, searchText, 0);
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
                    try { hwp.SetPos(eL, eP, ePos); } catch { }
                }
            }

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
            try { hwp.SetPos(endL, endP, endPos); } catch { }
            return true;
        }

        private static bool TryLocateHop(dynamic hwp, string hopText, int hopOcc, bool fromDocBegin, out int endL, out int endP, out int endPos)
        {
            endL = endP = endPos = 0;
            if (string.IsNullOrEmpty(hopText)) return false;
            var cands = BuildLocateCandidates(hopText);
            foreach (string cand in cands)
            {
                if (cand.Length < 3) continue;
                int steps;
                if (FindNthForwardFrom(hwp, cand, hopOcc, fromDocBegin, false, out steps))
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
                try { hwp.SetPos(startL, startP, startPos); } catch { }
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
                    try { hwp.SetPos(startL, startP, startPos); } catch { }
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
                            try { hwp.SetPos(cSL, cSP, cSPos); } catch { }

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

            bool found = false;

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

            if (focusWindow)
            {
                long hwnd = SafeHwnd(hwp);
                if (hwnd != 0)
                {
                    IntPtr ptr = new IntPtr(hwnd);
                    if (IsIconic(ptr)) ShowWindow(ptr, SW_RESTORE);
                    SetForegroundWindow(ptr);
                }
            }

            return found;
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
                        var raw = hwp.GetTextFile("TEXT", "saveblock");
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
