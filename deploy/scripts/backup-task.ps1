# Windows 定时备份脚本（配合“任务计划程序”每日运行）
param(
  [string]$ProjectDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [string]$BackupRoot = '',
  [int]$Keep = 14
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $ProjectDir
if (-not $BackupRoot) {
  $BackupRoot = Join-Path $ProjectDir 'backups'
}

$stamp = 'snap-' + (Get-Date -Format 'yyyy-MM-ddTHH-mm-ss')
$dest = Join-Path $BackupRoot $stamp

$nodeBin = Join-Path $ProjectDir 'node_modules\node-win-x64\bin\node.exe'
if (-not (Test-Path $nodeBin)) {
  $nodeBin = 'node'
}

Write-Output "开始备份至 $dest"
& $nodeBin --import tsx tools/data.ts backup $dest
if ($LASTEXITCODE -ne 0) {
  throw "备份失败，退出码 $LASTEXITCODE"
}

$snaps = Get-ChildItem -Path $BackupRoot -Directory -Filter 'snap-*' | Sort-Object Name
if ($snaps.Count -gt $Keep) {
  $toRemove = $snaps | Select-Object -First ($snaps.Count - $Keep)
  foreach ($d in $toRemove) {
    Write-Output "清理过期快照: $($d.FullName)"
    Remove-Item -LiteralPath $d.FullName -Recurse -Force
  }
}

Write-Output '备份完成'
