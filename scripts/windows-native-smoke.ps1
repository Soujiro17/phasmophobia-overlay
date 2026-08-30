[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$Executable,
  [int]$TimeoutSeconds = 20
)

$ErrorActionPreference = "Stop"
$resolvedExecutable = (Resolve-Path -LiteralPath $Executable).Path

if (-not ('PhasmoOverlay.NativeWindowProbe' -as [type])) {
  Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace PhasmoOverlay {
  public sealed class NativeWindowInfo {
    public IntPtr Handle;
    public string Title;
    public bool Visible;
  }

  public static class NativeWindowProbe {
    private delegate bool EnumWindowsProc(IntPtr handle, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr parameter);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr handle, StringBuilder text, int length);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr handle);

    public static List<NativeWindowInfo> ForProcess(uint processId) {
      var result = new List<NativeWindowInfo>();
      EnumWindows((handle, parameter) => {
        uint owner;
        GetWindowThreadProcessId(handle, out owner);
        if (owner != processId) return true;
        var title = new StringBuilder(512);
        GetWindowText(handle, title, title.Capacity);
        result.Add(new NativeWindowInfo {
          Handle = handle,
          Title = title.ToString(),
          Visible = IsWindowVisible(handle)
        });
        return true;
      }, IntPtr.Zero);
      return result;
    }
  }
}
"@
}

$process = Start-Process -FilePath $resolvedExecutable -PassThru
try {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $windows = @()
  do {
    Start-Sleep -Milliseconds 250
    $windows = @([PhasmoOverlay.NativeWindowProbe]::ForProcess([uint32]$process.Id))
  } while ((Get-Date) -lt $deadline -and -not $process.HasExited)

  $expectedTitles = [ordered]@{
    main = '^Phasmo Overlay$'
    evidence = '^Phasmo Overlay .+ Evidence$'
    timers = '^Phasmo Overlay .+ Timers$'
    bpm = '^Phasmo Overlay .+ BPM$'
    controls = '^Phasmo Overlay .+ Controls$'
  }
  $matched = [ordered]@{}
  foreach ($entry in $expectedTitles.GetEnumerator()) {
    $matches = @($windows | Where-Object { $_.Title -match $entry.Value })
    if ($matches.Count -ne 1) {
      $titles = ($windows | ForEach-Object { "0x{0:X}: '{1}' visible={2}" -f $_.Handle.ToInt64(), $_.Title, $_.Visible }) -join '; '
      throw "Expected exactly one HWND for $($entry.Key) ('$($entry.Value)'), found $($matches.Count): $titles"
    }
    $matched[$entry.Key] = $matches[0]
  }
  # WebView2 and the Windows input stack add child/utility HWNDs to the same
  # process. The contract is exact among the app's declared top-level titles;
  # the loop above already rejects duplicate or missing controller/panel HWNDs.
  if ($matched.main.Visible) {
    throw 'The hidden controller HWND is visible.'
  }
  $panelEntries = @('evidence', 'timers', 'bpm', 'controls')
  foreach ($panel in $panelEntries) {
    if (-not $matched[$panel].Handle -or $matched[$panel].Handle -eq [IntPtr]::Zero) {
      throw "The $panel panel did not materialize a valid HWND."
    }
    if (-not $matched[$panel].Visible) {
      throw "The $panel panel HWND is still hidden."
    }
  }
  [pscustomobject]@{
    status = 'PASS'
    processId = $process.Id
    hwnds = [ordered]@{
      main = ('0x{0:X}' -f $matched.main.Handle.ToInt64())
      evidence = ('0x{0:X}' -f $matched.evidence.Handle.ToInt64())
      timers = ('0x{0:X}' -f $matched.timers.Handle.ToInt64())
      bpm = ('0x{0:X}' -f $matched.bpm.Handle.ToInt64())
      controls = ('0x{0:X}' -f $matched.controls.Handle.ToInt64())
    }
  } | ConvertTo-Json -Depth 5
} finally {
  if (-not $process.HasExited) {
    Stop-Process -Id $process.Id -Force
  }
}
