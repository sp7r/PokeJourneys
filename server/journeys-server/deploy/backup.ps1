# Keeps copies of the PokeJourneys server's data on this PC, so trainers' money, bags and Vault Pokémon survive if the
# Oracle VM is lost (the server's own daily backups live on the VM itself): a fresh database backup made by the server,
# checked against its SHA-256, and every release APK not here yet. The newest -Keep database copies are kept.
#   powershell -File server/journeys-server/deploy/backup.ps1 [-Destination <folder>] [-Keep 30]
#   powershell -File server/journeys-server/deploy/backup.ps1 -Schedule [-At 04:00]
# -Schedule also adds a Windows scheduled task that runs it every day (while this user is signed in, or as soon after
# as the PC is on). It uses the VM and key deploy.ps1 remembered.
# To restore on a server: stop it (sudo systemctl stop pokejourneys), copy a database from here over
# /var/lib/pokejourneys/journeys.db, delete journeys.db-wal and journeys.db-shm beside it, start it again; release
# APKs go in /var/lib/pokejourneys/releases/.
param(
    [string]$Destination = (Join-Path $env:LOCALAPPDATA 'PokeJourneysDeploy\backups'),
    [int]$Keep = 30,
    [switch]$Schedule,
    [string]$At = '04:00'
)

$ErrorActionPreference = 'Stop'
$settingsPath = Join-Path $env:LOCALAPPDATA 'PokeJourneysDeploy/oracle.json'
if (-not (Test-Path -LiteralPath $settingsPath)) { throw 'Deploy the server once with deploy.ps1 first: it remembers the VM.' }
$settings = Get-Content -Raw -LiteralPath $settingsPath | ConvertFrom-Json
$target = $settings.target
$ssh = @('-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=15')
if ($settings.key) { $ssh += @('-i', $settings.key) }

if ($Schedule) {
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Destination `"$Destination`" -Keep $Keep"
    $when = New-ScheduledTaskTrigger -Daily -At $At
    $how = New-ScheduledTaskSettingsSet -StartWhenAvailable
    Register-ScheduledTask -TaskName 'PokeJourneys server backup' -Action $action -Trigger $when -Settings $how -Force | Out-Null
    Write-Host "Scheduled every day at $At ('PokeJourneys server backup' in Task Scheduler). Backing up once now."
}

function Remote([string[]]$arguments) {
    $out = & ssh @ssh $target (@('bash', '/tmp/pj-backup.sh') + $arguments)
    if ($LASTEXITCODE -ne 0) { throw "The VM step '$($arguments -join ' ')' failed (exit $LASTEXITCODE)." }
    return @($out | Where-Object { $_ })
}

# One staged file copied here, kept only if its SHA-256 matches the VM's.
function Fetch([string]$line, [string]$folder) {
    $sha, $name = $line -split '\s+', 2
    $local = Join-Path $folder $name
    & scp @ssh "${target}:/tmp/pj-backup/$name" $local
    if ($LASTEXITCODE -ne 0) { throw "Copying $name failed." }
    $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $local).Hash.ToLowerInvariant()
    if ($got -ne $sha) {
        Remove-Item -LiteralPath $local
        throw "$name arrived damaged (SHA-256 $got, expected $sha)."
    }
    return $name
}

$database = Join-Path $Destination 'database'
$releases = Join-Path $Destination 'releases'
New-Item -ItemType Directory -Force -Path $database, $releases | Out-Null
& scp @ssh (Join-Path $PSScriptRoot 'backup-remote.sh') "${target}:/tmp/pj-backup.sh"
if ($LASTEXITCODE -ne 0) { throw "Can't reach $target." }
try {
    Write-Host "Database: $(Fetch (Remote @('database') | Select-Object -Last 1) $database)"
    $missing = @(Remote @('releases') | ForEach-Object {
        $apk, $size = $_ -split ' ', 2
        $here = Join-Path $releases $apk
        if (-not (Test-Path -LiteralPath $here) -or (Get-Item -LiteralPath $here).Length -ne [long]$size) { $apk }
    })
    if ($missing.Count -gt 0) { foreach ($line in Remote (@('stage') + $missing)) { Write-Host "Release: $(Fetch $line $releases)" } }
}
finally {
    & ssh @ssh $target 'bash /tmp/pj-backup.sh clean; rm -f /tmp/pj-backup.sh' | Out-Null
}
Get-ChildItem -LiteralPath $database -Filter 'journeys-*.db' | Sort-Object Name -Descending | Select-Object -Skip $Keep | Remove-Item
Write-Host "Done: $Destination"
