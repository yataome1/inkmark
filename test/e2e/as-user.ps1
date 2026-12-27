# Run a command line as a normal (medium integrity) user from an elevated CI shell and return its exit code (specs/033 T004).
# `runas /trustlevel` keeps high integrity, and WebView2 then ignores the environment variable for the debug port. ASCII only.
param([string]$CommandLine)
$ErrorActionPreference = 'Stop'
Add-Type -Namespace E2E -Name User -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] struct SA { public IntPtr Sid; public uint Attributes; }
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int cb; public string r, desktop, title; public int x, y, w, h, cx, cy, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
[StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr process, thread; public int pid, tid; }
[DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
[DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr t);
[DllImport("advapi32.dll", SetLastError = true)] static extern bool CreateRestrictedToken(IntPtr t, uint flags, uint a, IntPtr b, uint c, IntPtr d, uint e, IntPtr f, out IntPtr r);
[DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSidToSid(string s, out IntPtr sid);
[DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr t, int kind, ref SA info, int size);
[DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessAsUser(IntPtr t, string app, System.Text.StringBuilder cmd, IntPtr a, IntPtr b, bool inherit, uint flags, IntPtr env, string dir, ref SI si, out PI pi);
[DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
[DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out int code);
static void Check(bool ok, string what) { if (!ok) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), what); }
public static int Run(string cmd, string dir) {
  IntPtr t, r, sid; PI pi; int code;
  Check(OpenProcessToken(GetCurrentProcess(), 0xF01FF, out t), "OpenProcessToken");
  Check(CreateRestrictedToken(t, 4, 0, IntPtr.Zero, 0, IntPtr.Zero, 0, IntPtr.Zero, out r), "CreateRestrictedToken"); // LUA_TOKEN
  Check(ConvertStringSidToSid("S-1-16-8192", out sid), "ConvertStringSidToSid"); // medium integrity
  var sa = new SA { Sid = sid, Attributes = 0x20 };
  Check(SetTokenInformation(r, 25, ref sa, Marshal.SizeOf(typeof(SA))), "SetTokenInformation");
  var si = new SI(); si.cb = Marshal.SizeOf(typeof(SI)); si.desktop = "winsta0\\default";
  Check(CreateProcessAsUser(r, null, new System.Text.StringBuilder(cmd), IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, dir, ref si, out pi), "CreateProcessAsUser");
  WaitForSingleObject(pi.process, 600000);
  GetExitCodeProcess(pi.process, out code);
  return code;
}
'@
exit [E2E.User]::Run($CommandLine, (Get-Location).Path)
