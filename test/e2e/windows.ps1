# Native side of the Windows driver (specs/033): window title, dialogs, close, clipboard.
# One JSON request per stdin line, one JSON response per stdout line. ASCII only: PowerShell 5.1 reads BOM-less files as ANSI.
param([int]$ProcessId)
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type -Namespace E2E -Name Win -UsingNamespace System.Text, System.Collections.Generic -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, StringBuilder l);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessage")] static extern IntPtr SetText(IntPtr h, uint m, IntPtr w, string l);
[DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
[DllImport("user32.dll", EntryPoint = "SendMessage")] static extern IntPtr Send(IntPtr h, uint m, IntPtr w, IntPtr l);
// Select all, then EM_REPLACESEL: unlike WM_SETTEXT it notifies the dialog, which otherwise keeps the old name
public static void Put(IntPtr h, string s) { Send(h, 0xB1, IntPtr.Zero, (IntPtr)(-1)); SetText(h, 0xC2, (IntPtr)1, s); }
delegate bool EnumProc(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc f, IntPtr l);
public static string Class(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
public static string Text(IntPtr h) { var s = new StringBuilder(1024); SendMessage(h, 0x0D, (IntPtr)1024, s); return s.ToString(); }
public static IntPtr[] Children(IntPtr h) { var r = new List<IntPtr>(); EnumChildWindows(h, (c, l) => { r.Add(c); return true; }, IntPtr.Zero); return r.ToArray(); }
'@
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

# Push buttons are real child windows; UI Automation reports them without a Button type here
function Buttons($d) {
  [E2E.Win]::Children([IntPtr]$d.Current.NativeWindowHandle) | Where-Object { [E2E.Win]::Class($_) -eq 'Button' -and [E2E.Win]::IsWindowVisible($_) } |
    ForEach-Object { @{ handle = $_; name = [E2E.Win]::Text($_).Replace('&', '') } }
}

# File dialogs: the name box is an Edit with id 1148 (open), 1152 (folder) or 1001 (save, or inside a combo box); button 1 confirms
function Visible($d, $class) { [E2E.Win]::Children([IntPtr]$d.Current.NativeWindowHandle) | Where-Object { [E2E.Win]::Class($_) -eq $class -and [E2E.Win]::IsWindowVisible($_) } }
function FileEdit($d) {
  $all = @(Visible $d 'Edit')
  foreach ($id in 1152, 1148, 1001) { $e = $all | Where-Object { [E2E.Win]::GetDlgCtrlID($_) -eq $id } | Select-Object -First 1; if ($e) { return $e } }
}
function Confirm($d) { Visible $d 'Button' | Where-Object { [E2E.Win]::GetDlgCtrlID($_) -eq 1 } | Select-Object -First 1 }
# CF_HTML needs byte offsets in the header
function HtmlFormat($html) {
  $start = '<html><body><!--StartFragment-->'; $end = '<!--EndFragment--></body></html>'
  $head = "Version:0.9`r`nStartHTML:{0:D10}`r`nEndHTML:{1:D10}`r`nStartFragment:{2:D10}`r`nEndFragment:{3:D10}`r`n"
  $n = ($head -f 0, 0, 0, 0).Length; $f = $n + $start.Length; $g = $f + $utf8.GetByteCount($html)
  ($head -f $n, ($g + $end.Length), $f, $g) + $start + $html + $end
}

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
          $r = @{ texts = @($d.Current.Name) + (Names $d $T::Text); buttons = @(Buttons $d | ForEach-Object { $_.name }) }
          if (-not $r.buttons) {
            $r.controls = @($d.FindAll($S::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { "$($_.Current.ControlType.ProgrammaticName) $($_.Current.ClassName) '$($_.Current.Name)'" })
          }
        }
      }
      'press' {
        $d = Dialog
        if (-not $d) { throw 'no dialog' }
        $b = Buttons $d | Where-Object { $_.name -eq $q.label } | Select-Object -First 1
        if (-not $b) { throw 'no such button' }
        [void][E2E.Win]::PostMessage($b.handle, 0xF5, [IntPtr]::Zero, [IntPtr]::Zero) # BM_CLICK
      }
      'panel' {
        $d = Dialog
        if ($d -and (FileEdit $d) -and (Confirm $d)) { $r = @{ title = $d.Current.Name } }
      }
      'controls' {
        $d = Dialog
        if ($d) { $r = @([E2E.Win]::Children([IntPtr]$d.Current.NativeWindowHandle) | ForEach-Object { "$([E2E.Win]::Class($_)) #$([E2E.Win]::GetDlgCtrlID($_)) '$([E2E.Win]::Text($_))' $([E2E.Win]::IsWindowVisible($_))" }) }
      }
      'choose' {
        $d = Dialog
        if (-not $d) { throw 'no dialog' }
        [E2E.Win]::Put((FileEdit $d), $q.path)
        [void][E2E.Win]::PostMessage((Confirm $d), 0xF5, [IntPtr]::Zero, [IntPtr]::Zero) # BM_CLICK
      }
      'screen' {
        $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $i = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
        [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
        $i.Save($q.path)
      }
      'clip' {
        $o = New-Object System.Windows.Forms.DataObject
        if ($q.html) { $o.SetData('HTML Format', (New-Object IO.MemoryStream(, $utf8.GetBytes((HtmlFormat $q.html))))) }
        $o.SetText($q.text)
        [System.Windows.Forms.Clipboard]::SetDataObject($o, $true)
      }
      'clear' { [System.Windows.Forms.Clipboard]::Clear() }
      'png' {
        $png = [System.Windows.Forms.Clipboard]::GetData('PNG')
        if ($png) { [IO.File]::WriteAllBytes($q.path, $png.ToArray()); $r = $png.Length }
      }
      default { throw "unknown op $($q.op)" }
    }
    $out = @{ ok = $r }
  } catch { $out = @{ error = "$_" } }
  [Console]::Out.WriteLine((ConvertTo-Json $out -Compress -Depth 5))
}
