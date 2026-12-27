[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$TaskName,
  [Parameter(Mandatory = $true)][string]$NodePath,
  [Parameter(Mandatory = $true)][string]$WorkerPath,
  [Parameter(Mandatory = $true)][string]$RootPath,
  [Parameter(Mandatory = $true)][string]$Time,
  [Parameter(Mandatory = $true)][string]$TransactionPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'windows-reminder-task-common.ps1')

# Reject a stale or foreign task inside this helper as well as at the caller.
# The portable transaction owns the snapshot until settings are committed.
try {
  $Paths = Assert-ReminderTaskArguments -TaskName $TaskName -NodePath $NodePath -WorkerPath $WorkerPath -RootPath $RootPath -Time $Time
  $UserSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $DataDirectory = [IO.Path]::GetFullPath((Join-Path $Paths.RootPath 'data'))
  $TransactionPath = [IO.Path]::GetFullPath($TransactionPath)
  if ([IO.Path]::GetDirectoryName($TransactionPath) -ne $DataDirectory -or
      [IO.Path]::GetFileName($TransactionPath) -notmatch '^\.scheduler-task-[a-f0-9]{32}\.json$') {
    throw 'INVALID_TASK_SNAPSHOT_PATH'
  }
  $Task = Get-ReminderExactTask $TaskName
  if ($null -eq $Task) { throw 'TASK_CHANGED_SINCE_INSPECTION' }
  Assert-ReminderPreviousTask $Task $UserSid
  $Inspection = Get-ReminderTaskInspection -TaskName $TaskName -NodePath $Paths.NodePath -WorkerPath $Paths.WorkerPath -RootPath $Paths.RootPath -Time $Time -ExpectedUserSid $UserSid
  if ($Inspection.status -notin @('current', 'disabled') -or -not $Inspection.definitionValid) {
    throw 'TASK_OWNERSHIP_UNCERTAIN'
  }
  $PreviousXml = Export-ScheduledTask -TaskName $TaskName -TaskPath '\' -ErrorAction Stop
  $Snapshot = [pscustomobject]@{
    taskName = $TaskName; userSid = $UserSid; root = $Paths.RootPath
    existed = $true; xml = [string]$PreviousXml; enabled = [bool]$Task.Settings.Enabled
  }
  $Bytes = [Text.UTF8Encoding]::new($false).GetBytes(($Snapshot | ConvertTo-Json -Depth 5 -Compress))
  $Stream = [IO.File]::Open($TransactionPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try { $Stream.Write($Bytes, 0, $Bytes.Length); $Stream.Flush($true) } finally { $Stream.Dispose() }
  $Current = Get-ReminderExactTask $TaskName
  Assert-ReminderPreviousTask $Current $UserSid
  if ($null -eq $Current -or [IO.Path]::GetFullPath([string]$Current.Actions[0].WorkingDirectory) -ne $Paths.RootPath) {
    throw 'TASK_CHANGED_SINCE_SNAPSHOT'
  }
  $CurrentXml = Export-ScheduledTask -TaskName $TaskName -TaskPath '\' -ErrorAction Stop
  if ((Get-ReminderComparableXml $CurrentXml) -ne (Get-ReminderComparableXml $PreviousXml)) {
    throw 'TASK_CHANGED_SINCE_SNAPSHOT'
  }
} catch {
  [Console]::Error.WriteLine('ANTHROPOLOGY_CANTEEN_SCHEDULER_SNAPSHOT_FAILED')
  exit 1
}
Unregister-ScheduledTask -TaskName $TaskName -TaskPath '\' -Confirm:$false -ErrorAction Stop
if ($null -ne (Get-ReminderExactTask $TaskName)) { throw 'TASK_STILL_PRESENT' }
@{ status = 'missing'; installed = $false } | ConvertTo-Json -Compress
