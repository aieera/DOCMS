<#
.SYNOPSIS
  Installs the SeDoc sync agent (dms-sync) as a per-user scheduled task.

.DESCRIPTION
  The agent starts when you sign in to Windows, keeps running in the background
  and is restarted if it exits. It runs as YOU, not as SYSTEM, and mirrors the
  workspace into a folder of your choice.

  The API key is NOT a parameter (it would land in your shell history). Set the
  DMS_SYNC_KEY environment variable before running, or type it when asked.

  Windows PowerShell 5.1 or later. If scripts are blocked on this PC, run:
    powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 ...

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 `
    -Base https://dms.example.com `
    -Workspace aaaa1111-2222-4333-8444-555566667777 `
    -DeviceId 3f2a9c1e-1111-4222-8333-444455556666 `
    -Dir C:\Users\me\SeDoc
#>
[CmdletBinding()]
param(
  [string]$Base,
  [string]$Workspace,
  [string]$DeviceId,
  [string]$Dir,
  [string]$Interval = '15s',
  [string]$Binary,
  [switch]$NoStart,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$TaskName = 'SeDoc Sync Agent'
$AppDir   = Join-Path $env:LOCALAPPDATA 'SeDoc'
$BinPath  = Join-Path $AppDir 'dms-sync.exe'
$EnvFile  = Join-Path $AppDir 'dms-sync.env'
$Runner   = Join-Path $AppDir 'run-dms-sync.ps1'

function Fail([string]$Message) {
  Write-Error ("install-windows.ps1: " + $Message)
  exit 1
}

# ---- uninstall --------------------------------------------------------------
if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Get-Process -Name 'dms-sync' -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -eq $BinPath } |
    Stop-Process -Force -ErrorAction SilentlyContinue
  foreach ($f in @($BinPath, $EnvFile, $Runner)) {
    if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force }
  }
  Write-Host 'dms-sync agent removed. The mirror folder was left untouched.'
  exit 0
}

# ---- validate everything before writing anything ----------------------------
$missing = @()
if (-not $Base)      { $missing += '-Base' }
if (-not $Workspace) { $missing += '-Workspace' }
if (-not $DeviceId)  { $missing += '-DeviceId' }
if (-not $Dir)       { $missing += '-Dir' }
if ($missing.Count -gt 0) {
  Fail ('missing required parameter(s): ' + ($missing -join ' ') + '. See: Get-Help .\install-windows.ps1 -Full')
}

$Base = $Base.TrimEnd('/')
if ($Base -notmatch '^https?://\S+$') { Fail '-Base must start with http:// or https://' }

$uuidRe = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
if ($Workspace -notmatch $uuidRe) { Fail '-Workspace must be a UUID' }
if ($DeviceId  -notmatch $uuidRe) { Fail '-DeviceId must be a UUID' }
if ($Interval  -notmatch '^[0-9]+(ms|s|m|h)$') { Fail '-Interval must look like 15s, 1m or 1h' }
if (-not [System.IO.Path]::IsPathRooted($Dir)) { Fail '-Dir must be an absolute path, e.g. C:\Users\me\SeDoc' }

if (-not $Binary) { $Binary = Join-Path $PSScriptRoot 'dms-sync.exe' }
if (-not (Test-Path -LiteralPath $Binary)) { Fail ('dms-sync.exe not found: ' + $Binary + ' (use -Binary)') }
# A downloaded, unsigned file is flagged "from the internet"; clear that so it
# will run. This is the user's own installer.
Unblock-File -LiteralPath $Binary -ErrorAction SilentlyContinue
& $Binary -version | Out-Null
if ($LASTEXITCODE -ne 0) { Fail ($Binary + ' does not run on this PC (wrong CPU build? use windows-amd64 for Intel/AMD, windows-arm64 for ARM)') }

$Key = $env:DMS_SYNC_KEY
if (-not $Key) {
  try {
    $secure = Read-Host 'SeDoc API key (vdms_...)' -AsSecureString
  } catch {
    Fail 'no API key: set the DMS_SYNC_KEY environment variable and run again'
  }
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $Key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}
if ($Key -notmatch '^vdms_[A-Za-z0-9]+$') { Fail 'that does not look like a SeDoc API key (expected vdms_...)' }

# ---- write ------------------------------------------------------------------
New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
Copy-Item -LiteralPath $Binary -Destination $BinPath -Force

# Create the key file empty, lock it to the installing user, THEN put the key in
# it, so it is never readable by other accounts, not even briefly.
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
New-Item -ItemType File -Force -Path $EnvFile | Out-Null
icacls $EnvFile /inheritance:r /grant:r ($me + ':(R,W)') | Out-Null
if ($LASTEXITCODE -ne 0) { Fail ('could not restrict access to ' + $EnvFile) }
$lines = @(
  ('DMS_SYNC_BASE=' + $Base),
  ('DMS_SYNC_KEY=' + $Key),
  ('DMS_SYNC_WORKSPACE=' + $Workspace),
  ('DMS_SYNC_DEVICE_ID=' + $DeviceId)
)
Set-Content -LiteralPath $EnvFile -Value $lines -Encoding Ascii

# The task runs this small wrapper: it loads the key from the locked file into
# the environment (so it never appears on a command line) and starts the agent.
$dirQuoted = $Dir.Replace("'", "''")
$wrapper = @(
  '$ErrorActionPreference = ''Stop''',
  '$here = Split-Path -Parent $MyInvocation.MyCommand.Path',
  'Get-Content -LiteralPath (Join-Path $here ''dms-sync.env'') | ForEach-Object {',
  '  if ($_ -match ''^([A-Z_]+)=(.*)$'') { Set-Item -Path (''Env:'' + $Matches[1]) -Value $Matches[2] }',
  '}',
  '$log = Join-Path $here ''dms-sync.log''',
  'if ((Test-Path -LiteralPath $log) -and ((Get-Item -LiteralPath $log).Length -gt 5MB)) {',
  '  Move-Item -LiteralPath $log -Destination ($log + ''.1'') -Force',
  '}',
  ('& (Join-Path $here ''dms-sync.exe'') -dir ''' + $dirQuoted + ''' -interval ''' + $Interval + ''' *>> $log'),
  'exit $LASTEXITCODE'
)
Set-Content -LiteralPath $Runner -Value $wrapper -Encoding Ascii

if ($NoStart) {
  Write-Host 'Files written (task not registered: -NoStart).'
  exit 0
}

# ---- register and start -----------------------------------------------------
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $Runner + '"')
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $me
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
  -Settings $settings -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host ('dms-sync is running and will start every time you sign in, mirroring into ' + $Dir)
Write-Host ('  log:     ' + (Join-Path $AppDir 'dms-sync.log'))
Write-Host '  remove:  powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -Uninstall'
