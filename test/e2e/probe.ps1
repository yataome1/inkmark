# Temporary diagnostics (specs/033 research): why does WebView2 not open the debugging port on the CI machine?
param([string]$Exe)
$Exe = (Resolve-Path $Exe).Path
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$key = 'HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
$me = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
"elevated: $($me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)); session: $((Get-Process -Id $PID).SessionId); interactive: $([Environment]::UserInteractive)"
Get-ItemProperty 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty pv
function Probe($name, $port) {
  "=== $name (port $port)"
  $p = Start-Process $Exe -PassThru
  Start-Sleep 15
  $p.Refresh()
  "exited: $($p.HasExited); title: '$($p.MainWindowTitle)'; handle: $($p.MainWindowHandle)"
  Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' } | ForEach-Object { "browser: $($_.CommandLine)" }
  try { (Invoke-WebRequest "http://127.0.0.1:$port/json" -UseBasicParsing -TimeoutSec 5).Content } catch { "http: $_" }
  Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -eq $port } | Format-Table LocalAddress, LocalPort, OwningProcess | Out-String
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $i = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  try { [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $i.Save("$PWD\probe-$name.png") } catch { "screenshot: $_" }
  taskkill /PID $p.Id /T /F | Out-Null
  Start-Sleep 2
}
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333'
Probe 'env' 9333
Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
New-Item $key -Force | Out-Null
New-ItemProperty $key -Name 'inkmark.exe' -Value '--remote-debugging-port=9334' -Force | Out-Null
Probe 'policy' 9334
Remove-Item $key -Recurse -Force
exit 0
