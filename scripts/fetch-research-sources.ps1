[CmdletBinding()]
param([string]$DuoSource = 'C:\Users\therm\Downloads\Duos')

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$duoTarget = Join-Path $projectRoot 'data\raw\brybry-duos'
$upstreamTarget = Join-Path $projectRoot 'data\raw\upstream'

if (-not (Test-Path -LiteralPath $DuoSource -PathType Container)) {
    throw "Duo source directory not found: $DuoSource"
}

New-Item -ItemType Directory -Force -Path $duoTarget, $upstreamTarget | Out-Null
Get-ChildItem -LiteralPath $DuoSource -File -Filter '*.txt' |
    Copy-Item -Destination $duoTarget -Force

$sources = @(
    @{ Name = 'pomatools-current-index.html'; Url = 'https://pomatools.site/' },
    @{ Name = 'pomatools-current-app.js'; Url = 'https://pomatools.site/assets/index-BoX8sBq1.js' },
    @{ Name = 'pomatools-current-app.js.map'; Url = 'https://pomatools.site/assets/index-BoX8sBq1.js.map' },
    @{ Name = 'pomatools-current-app.css'; Url = 'https://pomatools.site/assets/index-DnoZdjIO.css' },
    @{ Name = 'pomatools-legacy-index.html'; Url = 'https://pomatools.github.io/' },
    @{ Name = 'pomatools-legacy-main.js'; Url = 'https://pomatools.github.io/main.df16a9338a373a1c.js' },
    @{ Name = 'brybry-duo-index.html'; Url = 'https://pokemon.brybry.ch/masters/duo.html?pair=10021400000' },
    @{ Name = 'brybry-sync-pairs.js'; Url = 'https://pokemon.brybry.ch/masters/js/sync-pairs.js' },
    @{ Name = 'brybry-moves-passive-skills.js'; Url = 'https://pokemon.brybry.ch/masters/js/moves-passive-skills.js' },
    @{ Name = 'brybry-utils.js'; Url = 'https://pokemon.brybry.ch/masters/js/utils.js' }
)

$manifestSources = foreach ($source in $sources) {
    $destination = Join-Path $upstreamTarget $source.Name
    Invoke-WebRequest -Uri $source.Url -OutFile $destination -UseBasicParsing
    $file = Get-Item -LiteralPath $destination
    $hash = Get-FileHash -LiteralPath $destination -Algorithm SHA256
    [ordered]@{
        url = $source.Url
        file = $file.FullName.Substring($projectRoot.Length + 1).Replace('\', '/')
        bytes = $file.Length
        sha256 = $hash.Hash.ToLowerInvariant()
    }
}

$duoFiles = Get-ChildItem -LiteralPath $duoTarget -File -Filter '*.txt'
$joinedHashes = ($duoFiles | Get-FileHash -Algorithm SHA256 | ForEach-Object Hash | Sort-Object) -join ''
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $aggregateBytes = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($joinedHashes))
    $aggregateHash = -join ($aggregateBytes | ForEach-Object { $_.ToString('x2') })
}
finally {
    $sha.Dispose()
}

$manifest = [ordered]@{
    fetchedAt = (Get-Date).ToUniversalTime().ToString('o')
    duoSource = $DuoSource
    duoFileCount = $duoFiles.Count
    duoAggregateSha256 = $aggregateHash
    sources = $manifestSources
}
$manifestPath = Join-Path $projectRoot 'research-manifest.json'
$manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $manifestPath -Encoding utf8
Write-Output "Copied $($duoFiles.Count) duo sheets and fetched $($sources.Count) upstream files."
Write-Output "Manifest: $manifestPath"
