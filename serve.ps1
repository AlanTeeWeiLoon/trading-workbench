# THE launcher for the dashboard. Builds the frontend once, then runs ONE
# backend that serves BOTH the built UI and the /api on a network-reachable
# host, so the PC and your phone use the same process.
#
#   .\serve.ps1                # everyday use (PC + phone + the installed app)
#   .\serve.ps1 -Dev           # same, PLUS hot-reload for writing code
#   .\serve.ps1 -Demo          # no broker needed: synthetic data, orders off
#   .\serve.ps1 -SkipBuild     # reuse frontend\dist (faster restart, no rebuild)
#   .\serve.ps1 -Force         # kill whatever already holds the port, then start
#   .\serve.ps1 -BindHost 100.x.y.z   # bind ONLY the Tailscale IP
#
# Keep this on a PRIVATE network (home LAN / Tailscale). Do NOT port-forward it
# to the public internet - see docs/MOBILE_ACCESS.md.
#
# ASCII only in this file: PowerShell 5.1 mis-decodes em-dashes and then fails
# to parse the script with errors that point at the wrong line.
param(
    [string]$BindHost = '0.0.0.0',
    [int]$Port = 8000,
    [switch]$SkipBuild,
    [switch]$Dev,
    [switch]$Demo,
    [switch]$Force
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

# ---- pre-flight: exactly one backend may hold the port --------------------
# Windows happily binds BOTH 0.0.0.0:8000 and 127.0.0.1:8000 with no "port in
# use" error, then routes to the more specific one. A leftover dev backend
# therefore silently captures everything `tailscale serve` proxies (it targets
# 127.0.0.1:8000) while direct-IP requests reach this one. Both answer 200, so
# nothing looks wrong. Catch it here instead.
$listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
if ($listeners.Count -gt 0) {
    $pids = $listeners | Select-Object -ExpandProperty OwningProcess -Unique
    Write-Host ''
    Write-Host "Port $Port is already in use by $($pids.Count) process(es):" -ForegroundColor Yellow
    foreach ($procId in $pids) {
        $p = Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue
        $addrs = ($listeners | Where-Object { $_.OwningProcess -eq $procId } |
                  Select-Object -ExpandProperty LocalAddress) -join ', '
        Write-Host "  PID $procId  [$addrs]  started $($p.CreationDate)" -ForegroundColor Yellow
        if ($p) { Write-Host "    $($p.CommandLine)" -ForegroundColor DarkGray }
    }
    if ($Force) {
        Write-Host 'Stopping them (-Force)...' -ForegroundColor Yellow
        foreach ($procId in $pids) { & taskkill /PID $procId /T /F 2>$null | Out-Null }
        # uvicorn runs as a launcher process plus the worker that actually
        # holds the socket, and only the worker shows up as the listener.
        # Killing just that leaves the parent alive, still holding a moomoo
        # connection against the shared quota, so sweep any of ours that
        # survived rather than trusting the port to be the whole story.
        Start-Sleep -Seconds 1
        $orphans = Get-CimInstance Win32_Process -Filter "Name='python.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like '*uvicorn app.main:app*' }
        foreach ($o in $orphans) {
            Write-Host "  also stopping orphaned backend PID $($o.ProcessId)" -ForegroundColor DarkGray
            & taskkill /PID $o.ProcessId /T /F 2>$null | Out-Null
        }
        Start-Sleep -Seconds 1
    } else {
        Write-Host ''
        Write-Host 'Only ONE backend may run: the moomoo history quota is shared.' -ForegroundColor Yellow
        Write-Host 'Re-run with -Force to stop them automatically, or stop one yourself:' -ForegroundColor Yellow
        foreach ($procId in $pids) { Write-Host "  taskkill /PID $procId /T /F" -ForegroundColor Cyan }
        Write-Host ''
        exit 1
    }
}

# ---- build ----------------------------------------------------------------
# Built even in -Dev: without it port 8000 (and so the HTTPS URL and the
# installed phone app) would serve whatever was built last time, which looks
# like your edits silently not applying.
if (-not $SkipBuild) {
    Write-Host 'Building frontend (npm run build)...' -ForegroundColor Cyan
    Push-Location "$root\frontend"
    try { npm run build } finally { Pop-Location }
}
if (-not (Test-Path "$root\frontend\dist\index.html")) {
    Write-Host 'frontend\dist not found - run once WITHOUT -SkipBuild first.' -ForegroundColor Red
    exit 1
}

# ---- where to reach it ----------------------------------------------------
# Binding 0.0.0.0 covers the LAN interface AND the Tailscale interface, so the
# same run works at home and away with no rebind.
$tsExe = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
if (-not $tsExe -and (Test-Path "$env:ProgramFiles\Tailscale\tailscale.exe")) {
    $tsExe = "$env:ProgramFiles\Tailscale\tailscale.exe"
}
$tsIp = $null
$tsHttps = $null
if ($tsExe) {
    try { $tsIp = (& $tsExe ip -4 2>$null | Select-Object -First 1).Trim() } catch {}
    # `tailscale serve` gives a real HTTPS origin, which is what makes the app
    # installable and lets the offline cache run at all.
    try {
        $sv = (& $tsExe serve status 2>$null | Out-String)
        if ($sv -match 'https://([\w.-]+\.ts\.net)') { $tsHttps = "https://$($Matches[1])" }
    } catch {}
}
$lanIps = Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
    Where-Object { $_.IPAddress -ne $tsIp } |
    Select-Object -ExpandProperty IPAddress

Write-Host ''
if ($tsHttps) {
    Write-Host 'THE APP (installable, works offline) - anywhere, your devices only:' -ForegroundColor Green
    Write-Host "  $tsHttps" -ForegroundColor Green
} elseif ($tsIp) {
    Write-Host 'Remote (Tailscale) - anywhere, your logged-in devices only:' -ForegroundColor Green
    Write-Host "  http://${tsIp}:$Port" -ForegroundColor Green
    Write-Host '  For the installable/offline app, enable HTTPS once:' -ForegroundColor DarkGray
    Write-Host "    tailscale serve --bg $Port" -ForegroundColor DarkGray
} else {
    Write-Host 'Tailscale not detected - remote (off-Wi-Fi) access is not set up yet.' -ForegroundColor Yellow
    Write-Host '  Install Tailscale on this PC AND your phone, sign in to the SAME' -ForegroundColor Yellow
    Write-Host '  account on both, then re-run this script. See docs/MOBILE_ACCESS.md.' -ForegroundColor Yellow
}
Write-Host ''
Write-Host 'This PC:' -ForegroundColor Cyan
Write-Host "  http://localhost:$Port"
if ($lanIps) {
    Write-Host 'Home Wi-Fi (same network only):' -ForegroundColor Cyan
    foreach ($ip in $lanIps) { Write-Host "  http://${ip}:$Port" }
}

# ---- dev mode -------------------------------------------------------------
# One backend, two front ends. Vite proxies /api server-side to this same
# backend, so the dev server is an extra VIEW of it, not a second instance.
if ($Dev) {
    Write-Host ''
    Write-Host 'DEV (hot-reload; edits appear instantly, no rebuild):' -ForegroundColor Magenta
    Write-Host "  http://localhost:5173" -ForegroundColor Magenta
    if ($tsIp) { Write-Host "  http://${tsIp}:5173   (phone)" -ForegroundColor Magenta }
    Write-Host '  Use :5173 while coding - the URLs above serve the last BUILD.' -ForegroundColor DarkGray
    Write-Host '  Offline/installed-app behaviour only exists in the build, not here.' -ForegroundColor DarkGray
    Start-Process 'cmd.exe' -ArgumentList "/k cd /d `"$root\frontend`" && npm run dev"
}
Write-Host ''

# ---- demo mode ------------------------------------------------------------
# No OpenD, no broker account: synthetic prices, orders disabled. Its own DB
# file, so a demo run never touches data/cache.db.
if ($Demo) {
    $env:DEMO_MODE = 'true'
    $env:DB_PATH = 'data/demo.db'
    Write-Host 'DEMO MODE: synthetic market data, orders disabled (data\demo.db)' -ForegroundColor Cyan
}

# ---- run ------------------------------------------------------------------
Push-Location "$root\backend"
try {
    & .venv\Scripts\activate.ps1
    if ($Dev) {
        # --reload so Python edits take effect too.
        python -m uvicorn app.main:app --host $BindHost --port $Port --reload
    } else {
        python -m uvicorn app.main:app --host $BindHost --port $Port
    }
} finally { Pop-Location }
