# A harmless window that only paints its words and tells Windows nothing about them, as games do.
param([string]$Log)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object Windows.Forms.Form -Property @{ Text = 'Panda Painted Window'; Width = 460; Height = 330; StartPosition = 'Manual'; Left = 620; Top = 320; BackColor = 'White' }
$font = New-Object Drawing.Font 'Segoe UI', 13
$script:state = 'Nothing yet'
$f.Add_Paint({ param($s, $e)
  $size = $e.Graphics.MeasureString('Rotate picture', $font)
  $e.Graphics.DrawString('Rotate picture', $font, [Drawing.Brushes]::Black, ($f.ClientSize.Width - $size.Width) / 2, ($f.Height - $size.Height) / 2 - ($f.Height - $f.ClientSize.Height) + 8)
  $e.Graphics.DrawString('Open settings', $font, [Drawing.Brushes]::Black, 20, 20)
  $e.Graphics.DrawString($script:state, $font, [Drawing.Brushes]::Black, 20, 220) })
$f.Add_MouseClick({ [IO.File]::AppendAllText($Log, "clicked`n"); $script:state = 'Turned around'; $f.Invalidate() })
$f.Add_Shown({ [IO.File]::AppendAllText($Log, "painted`n") })
[void]$f.ShowDialog()
