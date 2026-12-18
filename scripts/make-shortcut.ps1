# Creates Ember.lnk in the project folder. It starts Ember without a terminal window.
$root = Split-Path $PSScriptRoot
$link = (New-Object -ComObject WScript.Shell).CreateShortcut("$root\Ember.lnk")
$link.TargetPath = "$root\node_modules\electron\dist\electron.exe"
$link.Arguments = "`"$root`""
$link.WorkingDirectory = $root
$link.IconLocation = "$root\assets\icon.ico"
$link.Save()
