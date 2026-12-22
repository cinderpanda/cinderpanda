# Creates Cinderpanda.lnk in the project folder. It starts Cinderpanda without a terminal window.
$root = Split-Path $PSScriptRoot
$link = (New-Object -ComObject WScript.Shell).CreateShortcut("$root\Cinderpanda.lnk")
$link.TargetPath = "$root\node_modules\electron\dist\Cinderpanda.exe"
$link.Arguments = "`"$root`""
$link.WorkingDirectory = $root
$link.IconLocation = "$root\assets\icon.ico"
$link.Save()
# The one from when the app was called Ember would start a program that is gone.
if ((Test-Path "$root\Cinderpanda.lnk") -and (Test-Path "$root\Ember.lnk")) { Remove-Item "$root\Ember.lnk" }
