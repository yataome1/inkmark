# Native side of the Windows driver (specs/033): window title, dialogs, close, clipboard.
# One JSON request per stdin line, one JSON response per stdout line. ASCII only: PowerShell 5.1 reads BOM-less files as ANSI.
param([int]$ProcessId)
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type -Namespace E2E -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);'
$A = [System.Windows.Automation.AutomationElement]
$T = [System.Windows.Automation.ControlType]
$S = [System.Windows.Automation.TreeScope]
function Cond($p, $v) { New-Object System.Windows.Automation.PropertyCondition($p, $v) }

function Main { (Get-Process -Id $ProcessId).MainWindowHandle }
# Task dialogs are top-level (owned) or child windows of the same process, class #32770
function Dialog {
  $c = New-Object System.Windows.Automation.AndCondition((Cond $A::ProcessIdProperty $ProcessId), (Cond $A::ClassNameProperty '#32770'))
  $d = $A::RootElement.FindFirst($S::Children, $c)
  if (-not $d) {
    $m = $A::RootElement.FindFirst($S::Children, (Cond $A::ProcessIdProperty $ProcessId))
    if ($m) { $d = $m.FindFirst($S::Descendants, $c) }
  }
  $d
}
function Names($root, $type) { @($root.FindAll($S::Descendants, (Cond $A::ControlTypeProperty $type)) | ForEach-Object { $_.Current.Name } | Where-Object { $_ }) }

while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $q = $line | ConvertFrom-Json
    $r = $null
    switch ($q.op) {
      'state' {
        $p = Get-Process -Id $ProcessId
        $r = @{ title = $p.MainWindowTitle; visible = [E2E.Win]::IsWindowVisible($p.MainWindowHandle) }
      }
      'close' { [void][E2E.Win]::PostMessage((Main), 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }
      'dialog' {
        $d = Dialog
        if ($d) {
          $r = @{ texts = @($d.Current.Name) + (Names $d $T::Text); buttons = @(Names $d $T::Button) }
        }
      }
      'press' {
        $d = Dialog
        if (-not $d) { throw 'no dialog' }
        $c = New-Object System.Windows.Automation.AndCondition((Cond $A::ControlTypeProperty $T::Button), (Cond $A::NameProperty $q.label))
        $b = $d.FindFirst($S::Descendants, $c)
        if (-not $b) { throw 'no such button' }
        $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      }
      'clear' { [System.Windows.Forms.Clipboard]::Clear() }
      'png' {
        $s = [System.Windows.Forms.Clipboard]::GetData('PNG')
        if ($s) { [IO.File]::WriteAllBytes($q.path, $s.ToArray()); $r = $s.Length }
      }
      default { throw "unknown op $($q.op)" }
    }
    $out = @{ ok = $r }
  } catch { $out = @{ error = "$_" } }
  [Console]::Out.WriteLine((ConvertTo-Json $out -Compress -Depth 5))
}
