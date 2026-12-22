<#
.SYNOPSIS
  把已发布 Release 的 latest.json 资产地址改成公开下载直链。

.DESCRIPTION
  tauri-action 生成的 latest.json 使用 api.github.com 的 release asset URL；
  该接口对匿名请求有速率限制，额度耗尽时应用内更新会在下载阶段 403。
  发布完成后运行本脚本，把每个平台 URL 改为
  https://github.com/<owner>/<repo>/releases/download/<tag>/<installer>。
  签名与版本字段保持不变，不重新打包也不重新签名。

.EXAMPLE
  $env:GH_TOKEN = $env:GITHUB_TOKEN
  ./scripts/publish-updater-manifest.ps1 -Repository owner/repo -Tag v0.4.1
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Repository,
    [Parameter(Mandatory = $true)]
    [string]$Tag,
    [switch]$NoUpload
)

$ErrorActionPreference = "Stop"

if ($Repository -notmatch '^[^/\s]+/[^/\s]+$') {
    throw "Repository 必须是 owner/repo，收到：$Repository"
}
if ($Tag -notmatch '^v\d+\.\d+\.\d+$') {
    throw "Tag 必须是 vX.Y.Z，收到：$Tag"
}
if (-not $NoUpload -and [string]::IsNullOrWhiteSpace($env:GH_TOKEN)) {
    throw "需要 GH_TOKEN（Actions 里用 secrets.GITHUB_TOKEN）才能替换 Release 资产。"
}

$version = $Tag.Substring(1)
$api = "https://api.github.com/repos/$Repository"
$headers = @{
    Accept = "application/vnd.github+json"
    "User-Agent" = "BiliMusic-Next-Updater-Manifest"
}
if (-not [string]::IsNullOrWhiteSpace($env:GH_TOKEN)) {
    $headers.Authorization = "Bearer $env:GH_TOKEN"
}

$release = Invoke-RestMethod -Uri "$api/releases/tags/$Tag" -Headers $headers -TimeoutSec 45
if ($release.tag_name -cne $Tag) { throw "Release 标签不一致：$($release.tag_name) != $Tag" }
if ($release.draft -or $release.prerelease) { throw "Release $Tag 还是草稿或预发布，不能写更新清单。" }

$installerAssets = @($release.assets | Where-Object { $_.name -match '(?i)-setup\.exe$' })
if ($installerAssets.Count -ne 1) {
    throw "预期一个 *-setup.exe 安装包，实际 $($installerAssets.Count) 个。"
}
$installer = $installerAssets[0].name
$latestAssets = @($release.assets | Where-Object { $_.name -ceq 'latest.json' })
if ($latestAssets.Count -ne 1) {
    throw "预期一个 latest.json 资产，实际 $($latestAssets.Count) 个。"
}

$downloadUrl = "https://github.com/$Repository/releases/download/$Tag/$([Uri]::EscapeDataString($installer))"
$manifestUrl = "https://github.com/$Repository/releases/download/$Tag/latest.json?cb=$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())"
$response = Invoke-WebRequest -Uri $manifestUrl -UseBasicParsing -TimeoutSec 45
$manifestText = if ($response.Content -is [byte[]]) {
    [Text.Encoding]::UTF8.GetString($response.Content)
} else {
    [string]$response.Content
}
$manifest = $manifestText | ConvertFrom-Json
if ($manifest.version -cne $version) {
    throw "latest.json 版本 $($manifest.version) 与标签 $Tag 不一致。"
}

$platforms = @($manifest.platforms.PSObject.Properties)
if ($platforms.Count -eq 0) { throw "latest.json 没有 platforms。" }
foreach ($platform in $platforms) {
    if (-not $platform.Value.PSObject.Properties.Name.Contains("url")) {
        throw "latest.json 的 $($platform.Name) 缺少 url。"
    }
    $platform.Value.url = $downloadUrl
}

$outDir = Join-Path ([IO.Path]::GetTempPath()) "bilimusic-updater-manifest"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$manifestPath = Join-Path $outDir "latest-$Tag.json"
$manifestJson = (($manifest | ConvertTo-Json -Depth 20) -replace "`r`n", "`n") + "`n"
[IO.File]::WriteAllText($manifestPath, $manifestJson, [Text.UTF8Encoding]::new($false))

Write-Host "最新清单版本：$($manifest.version)；平台：$($platforms.Name -join ', ')"
Write-Host "下载直链：$downloadUrl"
Write-Host "清单路径：$manifestPath（$((Get-Item -LiteralPath $manifestPath).Length) 字节）"

if ($NoUpload) {
    Write-Host "NoUpload：只生成并校验候选清单，不修改 GitHub Release。"
    exit 0
}

$assetId = [long]$latestAssets[0].id
Invoke-RestMethod -Method Delete -Uri "$api/releases/assets/$assetId" -Headers $headers -TimeoutSec 45 | Out-Null
Start-Sleep -Milliseconds 500

$uploadUrl = ([string]$release.upload_url) -replace '\{\?name,label\}', ('?name=' + [Uri]::EscapeDataString('latest.json'))
$bytes = [IO.File]::ReadAllBytes($manifestPath)
$uploaded = $null
for ($attempt = 1; $attempt -le 3; $attempt += 1) {
    try {
        $uploaded = Invoke-RestMethod -Method Post -Uri $uploadUrl -Headers $headers -ContentType "application/json" -Body $bytes -TimeoutSec 90
        break
    } catch {
        Write-Warning "上传 latest.json 第 $attempt 次失败：$($_.Exception.Message)"
        if ($attempt -lt 3) { Start-Sleep -Seconds 2 }
    }
}
if ($null -eq $uploaded) {
    throw "旧 latest.json 已删除，但新清单上传失败；原候选仍在 $manifestPath，请尽快重传。"
}
if ($uploaded.name -cne "latest.json" -or [long]$uploaded.size -ne $bytes.Length) {
    throw "上传后的 latest.json 校验异常：name=$($uploaded.name) size=$($uploaded.size) 期望=$($bytes.Length)"
}

Write-Host "已替换 Release $Tag 的 latest.json（asset id $($uploaded.id)，$($uploaded.size) 字节）。"
