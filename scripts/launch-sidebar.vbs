Option Explicit

Dim fso, shell, scriptDir, appRoot, bundledNode, nodeExe, launcherJs, nodeModulesDir, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
appRoot = fso.GetParentFolderName(scriptDir)
bundledNode = fso.BuildPath(appRoot, "runtime\node\node.exe")
launcherJs = fso.BuildPath(appRoot, "src\launcher.mjs")
nodeModulesDir = fso.BuildPath(appRoot, "node_modules")

If Not fso.FileExists(launcherJs) Then
  MsgBox "Cannot find launcher file:" & vbCrLf & launcherJs, vbCritical, "HWP AI Sidebar"
  WScript.Quit 1
End If

shell.CurrentDirectory = appRoot

If Not fso.FolderExists(nodeModulesDir) Then
  shell.Run """" & fso.BuildPath(appRoot, "start-sidebar.bat") & """", 1, False
  WScript.Quit 0
End If

If fso.FileExists(bundledNode) Then
  nodeExe = """" & bundledNode & """"
Else
  nodeExe = "node"
End If

cmd = nodeExe & " """ & launcherJs & """"
On Error Resume Next
shell.Run cmd, 0, False
If Err.Number <> 0 Then
  MsgBox "Failed to launch Node.js. Please install Node.js 22+ or reinstall via Setup.exe." & vbCrLf & vbCrLf & "Error: " & Err.Description, vbCritical, "HWP AI Sidebar"
  WScript.Quit 1
End If
On Error GoTo 0
