# ============================================================
# AI-OS Deployment Setup — Railway + Vercel
# Installs CLIs, sets env vars, triggers deploys
# ============================================================
param(
    [string]$RailwayToken = "rlwy_proj_sxQw4gpUdx8xxM91P7Mt6yvtrQlJSGPSaK4QT90e",
    [string]$HmacSecret   = "tj2bLcNEhLyeAOlUoZ7j9jEj4eSCsZgxvihXDzAgT6F5qTQ2GlDIlaF8zGq6viAs",
    [string]$OREngineURL   = "https://or-engine-production.up.railway.app"
)

$npm = "C:\Program Files\nodejs\npm.cmd"
$ErrorActionPreference = "Stop"

# ── helpers ──────────────────────────────────────────────────
function Step([string]$msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function OK([string]$msg)   { Write-Host "    OK: $msg" -ForegroundColor Green }
function Fail([string]$msg) { Write-Host "    FAIL: $msg" -ForegroundColor Red; exit 1 }

# ── 1. Install CLIs ──────────────────────────────────────────
Step "Installing Railway CLI"
& $npm install -g @railway/cli --prefer-offline 2>&1 | Select-Object -Last 3
$rlwy = (where.exe railway 2>$null)
if (-not $rlwy) { $rlwy = "$env:APPDATA\npm\railway.cmd" }
if (-not (Test-Path $rlwy)) { Fail "Railway CLI not found after install" }
OK "Railway CLI at $rlwy"

Step "Installing Vercel CLI"
& $npm install -g vercel --prefer-offline 2>&1 | Select-Object -Last 3
$vcl = (where.exe vercel 2>$null)
if (-not $vcl) { $vcl = "$env:APPDATA\npm\vercel.cmd" }
if (-not (Test-Path $vcl)) { Fail "Vercel CLI not found after install" }
OK "Vercel CLI at $vcl"

# ── 2. Railway — set env vars ─────────────────────────────────
Step "Setting Railway environment variables"
$env:RAILWAY_TOKEN = $RailwayToken

$vars = @{
    "OR_ENGINE_HMAC_SECRET"  = $HmacSecret
    "OR_ENGINE_JWT_ISSUER"   = "ai-os-platform"
    "OR_ENGINE_JWT_AUDIENCE" = "or-engine"
}

foreach ($kv in $vars.GetEnumerator()) {
    Write-Host "    railway variables set $($kv.Key)=..."
    $val = $kv.Value
    echo $val | & $rlwy variables set "$($kv.Key)=$val" --service or-engine 2>&1
}
OK "Railway vars set"

# ── 3. Railway — trigger redeploy ────────────────────────────
Step "Triggering Railway redeploy"
& $rlwy up --service or-engine --detach 2>&1
OK "Railway deploy triggered"

# ── 4. Vercel — set env vars (all environments) ──────────────
Step "Setting Vercel environment variables"
$vercelEnvs = @{
    "OR_ENGINE_ORIGIN"       = $OREngineURL
    "OR_ENGINE_HMAC_SECRET"  = $HmacSecret
    "OR_ENGINE_JWT_ISSUER"   = "ai-os-platform"
    "OR_ENGINE_JWT_AUDIENCE" = "or-engine"
}

foreach ($kv in $vercelEnvs.GetEnumerator()) {
    Write-Host "    vercel env add $($kv.Key)..."
    # Remove existing first (ignore error if not found)
    echo "y" | & $vcl env rm $kv.Key production --yes 2>&1 | Out-Null
    echo "y" | & $vcl env rm $kv.Key preview    --yes 2>&1 | Out-Null
    # Add for production + preview
    $kv.Value | & $vcl env add $kv.Key production 2>&1
    $kv.Value | & $vcl env add $kv.Key preview    2>&1
}
OK "Vercel vars set"

# ── 5. Vercel — redeploy ──────────────────────────────────────
Step "Triggering Vercel redeploy"
& $vcl deploy --prod --prebuilt 2>&1 | Select-Object -Last 5
OK "Vercel deploy triggered"

# ── 6. Health check ───────────────────────────────────────────
Step "Health check: OR-Engine on Railway"
Start-Sleep -Seconds 5
$wc = [System.Net.WebClient]::new()
try {
    $live  = $wc.DownloadString("$OREngineURL/health/live")
    $ready = $wc.DownloadString("$OREngineURL/health/ready")
    OK "/health/live  = $live"
    OK "/health/ready = $ready"
} catch {
    Fail "Health check failed: $_"
}

Write-Host "`n✅ All done." -ForegroundColor Green
