<#
.SYNOPSIS
  同步更新 BiliMusic Next 的版本号。

.DESCRIPTION
  把 app/src-tauri/tauri.conf.json、app/package.json、app/package-lock.json、
  app/src-tauri/Cargo.toml 和 app/src-tauri/Cargo.lock 中的版本号统一改为指定值，
  并在写入后校验全部一致。只改版本号，不动业务代码。

.EXAMPLE
  .\scripts\bump-version.ps1 0.2.0

.EXAMPLE
  pwsh -File scripts/bump-version.ps1 0.2.1
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Version
)

$ErrorActionPreference = "Stop"

if ($Version -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$') {
    Write-Host "版本号格式不合法：$Version（示例：0.2.0 或 1.0.0）" -ForegroundColor Red
    exit 1
}

$root = Split-Path -Parent $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)

# 每个目标用锚定到具体结构的正则，避免误改依赖自身的 version 字段。
$targets = @(
    @{
        Label    = "app/src-tauri/tauri.conf.json"
        Path     = Join-Path $root "app\src-tauri\tauri.conf.json"
        Pattern  = '(?m)^(  "version": ")([^"]+)(")'
        Expected = 1
    },
    @{
        Label    = "app/package.json"
        Path     = Join-Path $root "app\package.json"
        Pattern  = '(?m)^(  "version": ")([^"]+)(")'
        Expected = 1
    },
    @{
        Label    = "app/package-lock.json"
        Path     = Join-Path $root "app\package-lock.json"
        Pattern  = '("name": "bilimusic-next",\s*"version": ")([^"]+)(")'
        Expected = 2
    },
    @{
        Label    = "app/src-tauri/Cargo.toml"
        Path     = Join-Path $root "app\src-tauri\Cargo.toml"
        Pattern  = '(?m)^(version = ")([^"]+)(")'
        Expected = 1
    },
    @{
        Label    = "app/src-tauri/Cargo.lock"
        Path     = Join-Path $root "app\src-tauri\Cargo.lock"
        Pattern  = '(?m)^(name = "bilimusic-next"\r?\nversion = ")([^"]+)(")'
        Expected = 1
    }
)

$oldVersion = $null
$changed = 0

foreach ($target in $targets) {
    if (-not (Test-Path -LiteralPath $target.Path)) {
        Write-Host "找不到文件：$($target.Label)" -ForegroundColor Red
        exit 1
    }

    $text = [System.IO.File]::ReadAllText($target.Path, $utf8)
    $matchesFound = [regex]::Matches($text, $target.Pattern)
    if ($matchesFound.Count -ne $target.Expected) {
        Write-Host "版本字段数量异常：$($target.Label) 期望 $($target.Expected) 处，实际 $($matchesFound.Count) 处" -ForegroundColor Red
        exit 1
    }

    $currentVersion = $matchesFound[0].Groups[2].Value
    if ($null -eq $oldVersion) { $oldVersion = $currentVersion }

    if ($currentVersion -eq $Version) {
        Write-Host "$($target.Label)：已是 $Version"
        continue
    }

    $replacement = "`${1}$Version`${3}"
    $newText = [regex]::Replace($text, $target.Pattern, $replacement)
    [System.IO.File]::WriteAllText($target.Path, $newText, $utf8)
    $changed++
    Write-Host "$($target.Label)：$currentVersion -> $Version"
}

# 写入后回读，确认所有位置都已是新版本。
foreach ($target in $targets) {
    $text = [System.IO.File]::ReadAllText($target.Path, $utf8)
    $matchesFound = [regex]::Matches($text, $target.Pattern)
    if ($matchesFound.Count -ne $target.Expected) {
        Write-Host "写入后校验失败：$($target.Label) 字段数量异常" -ForegroundColor Red
        exit 1
    }
    foreach ($match in $matchesFound) {
        $value = $match.Groups[2].Value
        if ($value -ne $Version) {
            Write-Host "写入后校验失败：$($target.Label) 仍为 $value" -ForegroundColor Red
            exit 1
        }
    }
}

if ($changed -eq 0) {
    Write-Host "所有文件已是 $Version，未做修改。"
} else {
    Write-Host "版本已从 $oldVersion 更新为 $Version。下一步："
    Write-Host "  1. 在 变更日志.md 顶部补充本版发行说明"
    Write-Host "  2. 在 app/ 运行 npm run build、npm test；在 app/src-tauri/ 运行 cargo test --lib"
    Write-Host "  3. git add 相关文件并提交：chore(release): v$Version ..."
    Write-Host "  4. git tag -a v$Version -m `"BiliMusic Next v$Version`""
    Write-Host "  5. 推送提交与标签到 GitHub，由 Actions 的 tauri-action 构建 NSIS、签名并发布 Release"
}
