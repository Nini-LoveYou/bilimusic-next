<#
.SYNOPSIS
  从 变更日志.md 提取指定版本的发行说明。

.DESCRIPTION
  找到 `### vX.Y.Z · 标题` 版本小节，取标题和它到下一个标题之间的摘要，
  作为 GitHub Release 正文与应用内更新弹窗的「更新内容」。
  摘要写到 `#### 实现与验证`（或下一个 `###` / `##` / `#` 标题）之前；
  实现细节、验证记录留在 `#### 实现与验证` 里，不进发行说明。
  找不到版本小节或摘要为空时报错，避免发出没有更新内容的版本。

.EXAMPLE
  pwsh -File scripts/release-notes.ps1 v0.5.0

.EXAMPLE
  pwsh -File scripts/release-notes.ps1 -Tag v0.5.0 -OutFile notes.md
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Tag,
    [string]$ChangelogPath,
    [string]$OutFile
)

$ErrorActionPreference = "Stop"

$version = $Tag.Trim()
if ($version -match '^[vV]') { $version = $version.Substring(1) }
if ($version -notmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$') {
    throw "版本标签格式不合法：$Tag（示例：v0.5.0）"
}

if ([string]::IsNullOrWhiteSpace($ChangelogPath)) {
    $ChangelogPath = Join-Path (Split-Path -Parent $PSScriptRoot) "变更日志.md"
}
if (-not (Test-Path -LiteralPath $ChangelogPath)) {
    throw "找不到变更日志：$ChangelogPath"
}

$lines = [System.IO.File]::ReadAllLines($ChangelogPath, [System.Text.Encoding]::UTF8)
$headingPattern = '^###\s+v' + [regex]::Escape($version) + '(?=$|\s)'

$start = -1
for ($i = 0; $i -lt $lines.Count; $i += 1) {
    if ($lines[$i] -cmatch $headingPattern) {
        $start = $i
        break
    }
}
if ($start -lt 0) {
    throw "变更日志.md 中没有找到「### v$version」小节；发版前请先在文件顶部写这一版的发行说明。"
}

# 只取摘要：遇到更深一层的 `#### 实现与验证` 或下一个同级 / 上级标题就停。
$end = $lines.Count
for ($i = $start + 1; $i -lt $lines.Count; $i += 1) {
    if ($lines[$i] -match '^#{1,4}\s') {
        $end = $i
        break
    }
}

$title = $lines[$start].Substring(3).Trim()
$bodyLines = New-Object System.Collections.Generic.List[string]
for ($i = $start + 1; $i -lt $end; $i += 1) {
    $bodyLines.Add($lines[$i])
}
$body = ($bodyLines -join "`n").Trim()
if ([string]::IsNullOrWhiteSpace($body)) {
    throw "变更日志.md 的 v$version 小节只有标题、没有摘要；请在 `#### 实现与验证` 之前写用户能看懂的改动。"
}

$notes = "$title`n`n$body`n"
$utf8 = New-Object System.Text.UTF8Encoding($false)

if ([string]::IsNullOrWhiteSpace($OutFile)) {
    [Console]::OutputEncoding = $utf8
    [Console]::Out.Write($notes)
    exit 0
}

$outPath = [System.IO.Path]::GetFullPath($OutFile)
$outDir = Split-Path -Parent $outPath
if ($outDir -and -not (Test-Path -LiteralPath $outDir)) {
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
}
[System.IO.File]::WriteAllText($outPath, $notes, $utf8)
Write-Host "已生成 $Tag 的发行说明：$outPath（$($notes.Length) 字符）"
