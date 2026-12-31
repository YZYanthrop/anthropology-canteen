[CmdletBinding()]
param([switch]$VerifyOnly)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$Base = [IO.Path]::GetFullPath($PSScriptRoot)
$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$Node = Join-Path $Base 'runtime\node.exe'
$Observer = Join-Path $Base 'native-state.ps1'
$Driver = Join-Path $Base 'uac.mjs'
$Product = '7c67d7537cd5955215d728fe0a9ecdf9e5645d13'
$Archive = '67571fdb31c2e62d3033a46293ecb9329d778bbadd1b27b0aa364f75b13c83e1'
$Manifest = Get-Content -LiteralPath (Join-Path $Base 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($Manifest.product -cne $Product -or $Manifest.archiveSHA256 -cne $Archive -or
    $Manifest.tooling -cnotmatch '^[0-9a-f]{40}$') { throw 'Unexpected kit version' }
$Required = @('runtime/node.exe','reminder-scheduler.mjs','reminder-utils.mjs',
    'uac.mjs','offline-worker.mjs','native-state.ps1','run-uac.ps1',
    'tools/register-windows-reminder.ps1','tools/elevate-windows-reminder.ps1',
    'tools/inspect-windows-reminder.ps1','tools/windows-reminder-task-common.ps1')
foreach ($Key in $Required) {
    $File = Join-Path $Base $Key
    if ((Get-Item -LiteralPath $File).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Link in test kit' }
    if ((Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash -ne $Manifest.files.$Key) {
        throw "Test kit file differs: $Key"
    }
}
$env:NODE_OPTIONS = ''
$env:NODE_PATH = ''
$env:PATH = "$env:SystemRoot\System32\WindowsPowerShell\v1.0;$env:SystemRoot\System32;$env:SystemRoot"
if ((& $Node -p "process.platform + '/' + process.arch + '/' + process.version") -cne 'win32/x64/v24.14.0') {
    throw 'Unexpected Windows runtime'
}
if ($VerifyOnly) { Write-Output 'Kit files and runtime verified. No scheduler access.'; exit 0 }

$Identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$Principal = [Security.Principal.WindowsPrincipal]::new($Identity)
if (-not [Environment]::UserInteractive -or $Principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw '请在独立测试账户的普通桌面双击 START.cmd，不要以管理员身份启动。'
}
if (-not ((& "$env:SystemRoot\System32\whoami.exe" /groups /fo csv /nh) -match 'S-1-5-32-544')) {
    throw '此测试需要具有本机管理员组成员身份、以普通权限登录的独立测试账户。不要使用其他账户的密码。'
}
$Temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$Pending = Join-Path $Base 'pending.txt'
$Result = Join-Path $Base 'UAC-result.json'
$Started = [DateTime]::UtcNow.ToString('o')

function Read-Receipt([string]$Name) {
    Get-Content -LiteralPath (Join-Path $Reports ($Name + '.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
}
function Invoke-Stage([string]$Mode) {
    $Log = Join-Path $Reports ($Mode + '.log')
    & $Node $Driver "--$Mode" --source $Base --reports $Reports --product-sha $Product *> $Log
    if ($LASTEXITCODE -ne 0) { throw "步骤 $Mode 未通过。只在测试电脑本地查看详细记录。" }
}
function Get-Fixture {
    $Receipt = Read-Receipt 'owned'
    $Id = [string]$Receipt.config.installationId
    $Root = [IO.Path]::GetFullPath([string]$Receipt.scratch)
    if ($Receipt.productSHA -cne $Product -or $Receipt.testSHA -cne $Manifest.tooling -or
        $Id -cnotmatch '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' -or
        $Receipt.name -cne ('Anthropology Canteen Reminder ' + $Id.Substring(0,12)) -or
        [IO.Path]::GetDirectoryName($Root) -ne $Temp -or
        [IO.Path]::GetFileName($Root) -cnotmatch '^canteen-reissue-uac-[a-zA-Z0-9]{6}$' -or
        $Receipt.oldRoot -ne (Join-Path $Root 'old') -or $Receipt.newRoot -ne (Join-Path $Root 'new') -or
        ((Get-Item -LiteralPath $Root).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw '临时任务身份不符，未操作任务。'
    }
    return $Receipt
}
function Get-FixtureState($Item) {
    $Raw = & $PowerShellExe -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File $Observer -TaskName $Item.name -OwnedRoot $Item.scratch
    if ($LASTEXITCODE -ne 0 -or -not $Raw) { throw '无法核对临时任务归属，已停止。' }
    $State = $Raw | ConvertFrom-Json
    if ($State.userSid -ne $Identity.User.Value) { throw '测试账户发生变化。' }
    if ($State.exists -and $State.root -notin @($Item.oldRoot,$Item.newRoot)) { throw '非本次任务，未操作。' }
    return $State
}
function Clear-Fixture {
    $Item = Get-Fixture
    $Before = Get-FixtureState $Item
    if ($Before.exists) {
        Write-Host '清理本次临时任务。核实是本次 Windows PowerShell 提示后选择“是”。'
        $ArgsForCleanup = @('-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned',
            '-File',('"' + $Observer + '"'),'-Mode','Remove','-TaskName',('"' + $Item.name + '"'),
            '-OwnedRoot',('"' + $Item.scratch + '"'))
        $Clean = Start-Process -FilePath $PowerShellExe -ArgumentList $ArgsForCleanup -Verb RunAs -WindowStyle Hidden -PassThru -Wait
        if ($Clean.ExitCode -ne 0) { throw '清理未完成。请保留此目录并重新运行 START.cmd 以便重试清理。' }
    }
    if ((Get-FixtureState $Item).exists) { throw '临时任务仍存在。' }
    $Residue = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
        $_.CommandLine -and $_.CommandLine.IndexOf($Item.scratch + '\',[StringComparison]::OrdinalIgnoreCase) -ge 0
    })
    if ($Residue.Count) { throw '临时任务仍有对应进程。' }
    Invoke-Stage 'verify-cleanup'
    $End = Read-Receipt 'cleanup-confirmed'
    if (-not $End.taskAbsent -or $End.workerInvocations -ne 0) { throw '清理复核失败。' }
    Remove-Item -LiteralPath $Pending
    Write-Host '已确认临时任务和进程均不存在，离线程序执行次数为零。'
}

Write-Host 'Anthropology Canteen 1.3.6 真实 UAC 验收。仅在独立 Windows 测试账户中使用。'
Write-Host '不要使用日用账户，不要输入邮箱或其他管理员的凭据。核对每一步的系统提示。'
if ((Read-Host '确认这是独立测试账户后，输入 TEST 并回车。其他输入退出') -cne 'TEST') { exit 2 }
if (Test-Path -LiteralPath $Pending) {
    $RunId = (Get-Content -LiteralPath $Pending -Raw -Encoding ASCII).Trim()
    if ($RunId -cnotmatch '^[a-f0-9]{32}$') { throw '无效的本地清理记录。' }
    $Reports = Join-Path $Temp ('ac136-proof-' + $RunId)
    Write-Host '上次测试未正常结束。现在只复核及清理上次的临时任务。'
    Clear-Fixture
    exit 0
}
if (Test-Path -LiteralPath $Result) { throw '已有验收结果，请保留原件。' }
$RunId = [guid]::NewGuid().ToString('N')
$Reports = Join-Path $Temp ('ac136-proof-' + $RunId)
New-Item -ItemType Directory -Path $Reports | Out-Null
Write-Host "本机详细记录保存在 $Reports ，请勿上传。"
Invoke-Stage 'prepare'
$Fixture = Get-Fixture
if ((Get-FixtureState $Fixture).exists) { throw '任务名已占用，已停止。' }
Set-Content -LiteralPath $Pending -Value $RunId -Encoding ASCII
try {
    Write-Host '第 1 步。拒绝创建新任务，请在即将出现的 UAC 提示选择“否”。'
    Invoke-Stage 'cancel-new'
    $New = Read-Receipt 'cancel-new'
    if (-not $New.passed -or $New.task.exists) { throw '取消新建后任务状态异常。' }
    Write-Host '第 2 步。允许为旧测试目录注册临时任务，请核实 Windows PowerShell 提示并选择“是”。'
    Invoke-Stage 'register-old'
    $Old = (Read-Receipt 'registered-old').task
    if (-not $Old.enabled -or $Old.runLevel -ne 'Limited' -or $Old.root -ne $Fixture.oldRoot -or
        $Old.userSid -ne $Identity.User.Value -or @($Old.triggers).Count -ne 2 -or
        @($Old.triggers | Where-Object { -not $_.enabled }).Count -or
        'MSFT_TaskDailyTrigger' -notin $Old.triggers.type -or 'MSFT_TaskLogonTrigger' -notin $Old.triggers.type) {
        throw '注册的临时任务与预期不符。'
    }
    Write-Host '第 3 步。拒绝更新到新测试目录，请在 UAC 提示选择“否”。'
    Invoke-Stage 'cancel-update'
    $Update = Read-Receipt 'cancel-update'
    if (-not $Update.passed -or $Update.task.xml -cne $Old.xml) { throw '取消更新后任务定义发生变化。' }
    foreach ($Record in @($New,$Update)) {
        if (-not $Record.originalNativeStateUnchanged -or -not $Record.oldAndNewFilesUnchanged -or
            $Record.workerInvocations -ne 0 -or $Record.productSHA -cne $Product) { throw '原始证据不完整。' }
    }
} finally {
    Clear-Fixture
}
if ((Read-Host '如果亲自看到四个 UAC 提示并依次选择了 否、是、否、是，请输入 YES。否则直接回车') -cne 'YES') {
    throw '没有完整交互记录，未标为通过。'
}
[ordered]@{
    productSHA=$Product; toolingSHA=$Manifest.tooling; packageSHA256=$Archive
    run=$RunId; startedUTC=$Started; finishedUTC=[DateTime]::UtcNow.ToString('o')
    os=[Environment]::OSVersion.Version.ToString(); node='v24.14.0'; architecture='x64'
    isolatedAccountConfirmed=$true; humanChoicesConfirmed=@('No','Yes','No','Yes')
    cancelNew=$New.passed; noTaskAfterCancel=(-not $New.task.exists)
    registeredLimited=($Old.runLevel -eq 'Limited'); enabledTriggers=@($Old.triggers.type)
    cancelUpdate=$Update.passed; oldXmlPreserved=($Update.task.xml -ceq $Old.xml)
    bothDataTreesPreserved=($New.oldAndNewFilesUnchanged -and $Update.oldAndNewFilesUnchanged)
    taskAndProcessesAbsent=$true; workerInvocations=$Update.workerInvocations
} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $Result -Encoding UTF8
Write-Host '通过。仅回传本目录下的 UAC-result.json，不要发送其他文件或屏幕截图。'
