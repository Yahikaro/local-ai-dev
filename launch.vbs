Set sh = CreateObject("WScript.Shell")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
exe = dir & "\app\LocalAIDev.exe"
If CreateObject("Scripting.FileSystemObject").FileExists(exe) Then
  sh.Run """" & exe & """", 1, False
Else
  sh.Run "cmd /c node src\server.mjs --open >nul 2>&1", 0, False
End If
