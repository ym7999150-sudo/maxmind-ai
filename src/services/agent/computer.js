'use strict';
/** Windows mouse/keyboard/screen control. Arguments travel as JSON in an environment variable, never inside the script text. */
const { run, WIN } = require('./shell');
const CS = `
Add-Type -AssemblyName System.Drawing,System.Windows.Forms
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class MM {
 [StructLayout(LayoutKind.Sequential)] struct KB { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
 [StructLayout(LayoutKind.Sequential)] struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
 [StructLayout(LayoutKind.Explicit)] struct U { [FieldOffset(0)] public MI m; [FieldOffset(0)] public KB k; }
 [StructLayout(LayoutKind.Sequential)] struct IN { public uint type; public U u; }
 [DllImport("user32.dll")] static extern uint SendInput(uint n, IN[] i, int size);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
 [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
 public static void Mouse(uint f, int data) { var i = new IN(); i.type = 0; i.u.m.flags = f; i.u.m.data = unchecked((uint)data); SendInput(1, new[]{i}, Marshal.SizeOf(typeof(IN))); }
 public static void Key(ushort vk, ushort scan, uint f) { var i = new IN(); i.type = 1; i.u.k.vk = vk; i.u.k.scan = scan; i.u.k.flags = f; SendInput(1, new[]{i}, Marshal.SizeOf(typeof(IN))); }
 public static void Text(string s) { foreach (char c in s) { if (c == '\\n') { Key(13,0,0); Key(13,0,2); } else if (c != '\\r') { Key(0,c,4); Key(0,c,6); } System.Threading.Thread.Sleep(4); } }
}
'@
[void][MM]::SetProcessDPIAware()
$a = $env:MM_ACT | ConvertFrom-Json
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$s = [Math]::Min(1.0, 1366.0 / $b.Width)
function At { if ($a.x -ne $null) { [void][MM]::SetCursorPos([int]($a.x / $s), [int]($a.y / $s)); Start-Sleep -Milliseconds 60 } }
switch ($a.action) {
 'move' { At }
 'click' { At; $d=2;$u=4; if ($a.button -eq 'right') {$d=8;$u=16}; $n = 1; if ($a.double) {$n=2}; for($i=0;$i -lt $n;$i++){ [MM]::Mouse($d,0);[MM]::Mouse($u,0); Start-Sleep -Milliseconds 70 } }
 'drag' { At; [MM]::Mouse(2,0); Start-Sleep -Milliseconds 120; [void][MM]::SetCursorPos([int]($a.x2 / $s), [int]($a.y2 / $s)); Start-Sleep -Milliseconds 150; [MM]::Mouse(4,0) }
 'scroll' { At; [MM]::Mouse(0x800, [int]$a.amount * -120) }
 'type' { [MM]::Text([string]$a.text) }
 'key' { $v = @($a.codes); foreach($k in $v){[MM]::Key([uint16]$k,0,0)}; [array]::Reverse($v); foreach($k in $v){[MM]::Key([uint16]$k,0,2)} }
}
if ($a.action -ne 'screenshot') { Start-Sleep -Milliseconds 700 }
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$w = [int]($b.Width*$s); $h = [int]($b.Height*$s); $o = New-Object System.Drawing.Bitmap $bmp, $w, $h
$ms = New-Object System.IO.MemoryStream; $o.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
"IMG|$w|$h|" + [Convert]::ToBase64String($ms.ToArray())
`;
const VK = { ctrl: 17, control: 17, alt: 18, shift: 16, win: 91, enter: 13, return: 13, tab: 9, esc: 27, escape: 27, space: 32, backspace: 8, delete: 46, up: 38, down: 40, left: 37, right: 39, home: 36, end: 35, pageup: 33, pagedown: 34 };
function codes(combo) { return String(combo || '').toLowerCase().split('+').map((k) => k.trim()).filter(Boolean).map((k) => { if (VK[k]) return VK[k]; if (/^[a-z0-9]$/.test(k)) return k.toUpperCase().charCodeAt(0); const f = k.match(/^f(\d{1,2})$/); if (f && +f[1] <= 12) return 111 + +f[1]; throw new Error('Unknown key: ' + k); }); }
async function act(a, signal) {
  if (!WIN) throw new Error('Computer control is available on Windows only.');
  const o = { action: a.action }; for (const k of ['x', 'y', 'x2', 'y2', 'amount']) if (a[k] !== undefined && a[k] !== '') { const n = Number(a[k]); if (!Number.isFinite(n)) throw new Error(`${k} must be a number`); o[k] = n; }
  if (!['screenshot', 'move', 'click', 'drag', 'scroll', 'type', 'key'].includes(o.action)) throw new Error('Unknown action: ' + o.action);
  if (['move', 'click', 'drag'].includes(o.action) && (o.x === undefined || o.y === undefined)) throw new Error('x and y are required');
  if (o.action === 'type') o.text = String(a.text || '').slice(0, 5000); if (o.action === 'key') o.codes = codes(a.keys || a.text); if (a.button === 'right') o.button = 'right'; if (String(a.double) === 'true') o.double = true;
  const r = await run(CS, { timeoutMs: 30000, signal, env: { MM_ACT: JSON.stringify(o).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) }, max: 8e6 });
  const m = r.output.match(/IMG\|(\d+)\|(\d+)\|([A-Za-z0-9+/=]+)/); if (!m) throw new Error('Computer control failed: ' + (r.note || r.output.slice(0, 300)));
  return { width: +m[1], height: +m[2], image: { type: 'image', mime: 'image/jpeg', data: m[3] } };
}
module.exports = { act, codes, available: WIN };
