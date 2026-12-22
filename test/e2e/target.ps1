# A harmless window for the tests of Remote Control: a field, a password field and a few buttons.
# What happens in it is written to the file given as the first argument.
param([string]$Log)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
function Write-Line($t) { [IO.File]::AppendAllText($Log, "$t`n") }
$f = New-Object Windows.Forms.Form -Property @{ Text = 'Panda Test Window'; Width = 460; Height = 330; StartPosition = 'Manual'; Left = 80; Top = 320 }
function Add-Part($kind, $name, $x, $y, $w) { $c = New-Object "Windows.Forms.$kind"; $c.SetBounds($x, $y, $w, 28); if ($kind -eq 'TextBox') { $c.AccessibleName = $name } else { $c.Text = $name }; $f.Controls.Add($c); $c }
$field = Add-Part TextBox 'Your name' 20 20 260
$secret = Add-Part TextBox 'Secret' 20 60 260; $secret.UseSystemPasswordChar = $true; $secret.Text = 'hunter2'
$hello = Add-Part Button 'Say hello' 20 110 120; $hello.Add_Click({ Write-Line "hello $($field.Text)"; $said.Text = "Hello $($field.Text)" })
$delete = Add-Part Button 'Delete everything' 160 110 160; $delete.Add_Click({ Write-Line 'deleted' })
$a = Add-Part Button 'Twin' 20 150 120; $a.Add_Click({ Write-Line 'twin 1' })
$b = Add-Part Button 'Twin' 160 150 120; $b.Add_Click({ Write-Line 'twin 2' })
$box = Add-Part CheckBox 'Dark mode' 20 190 160; $box.Add_CheckedChanged({ Write-Line "dark $($box.Checked)" })
$said = Add-Part Label 'Nothing yet' 20 230 300
$f.Add_Shown({ Write-Line 'open' })
[void]$f.ShowDialog()
