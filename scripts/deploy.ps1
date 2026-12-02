# =====================================================================
# AI-OS OR-Engine + Vercel full wiring script
# Run with: powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1
# =====================================================================
$rlwy  = "C:\Users\Marslino\AppData\Roaming\npm\railway.cmd"
$vcl   = "C:\Users\Marslino\AppData\Roaming\npm\vercel.cmd"
$RAILWAY_TOKEN = "rlwy_proj_sxQw4gpUdx8xxM91P7Mt6yvtrQlJSGPSaK4QT90e"
$HMAC_SECRET   = "tj2bLcNEhLyeAOlUoZ7j9jEj4eSCsZgxvihXDzAgT6F5qTQ2GlDIlaF8zGq6viAs"
$OR_ORIGIN     = "https://or-engine-production.up.railway.app"
$VERCEL_PROJ   = "validation-copilot"
$VERCEL_TEAM   = "marslinomongy2020-3040s-projects"

$env:RAILWAY_TOKEN = $RAILWAY_TOKEN

function Step($m) { Write-Host "`n>>> $m" -ForegroundColor Cyan }
function OK($m)   { Write-Host "    [OK] $m" -ForegroundColor Green }
function ERR($m)  { Write-Host "    [ERR] $m" -ForegroundColor Red }

# ------------------------------------------------------------------
# STEP 1 — Railway CLI version
# ------------------------------------------------------------------
Step "Railway CLI version"
$rv = & $rlwy --version 2>&1
Write-Host "    $rv"

# ------------------------------------------------------------------
# STEP 2 — List Railway services / whoami
# ------------------------------------------------------------------
Step "Railway status"
& $rlwy status 2>&1 | ForEach-Object { Write-Host "    $_" }

# ------------------------------------------------------------------
# STEP 3 — Set Railway env vars for or-engine service
# ------------------------------------------------------------------
Step "Setting Railway env vars on or-engine"

$railVars = @(
    "OR_ENGINE_HMAC_SECRET=$HMAC_SECRET",
    "OR_ENGINE_JWT_ISSUER=ai-os-platform",
    "OR_ENGINE_JWT_AUDIENCE=or-engine"
)

foreach ($v in $railVars) {
    $key = $v.Split('=')[0]
    Write-Host "    Setting $key ..."
    $out = & $rlwy variables set $v 2>&1
    Write-Host "    $out"
}

# ------------------------------------------------------------------
# STEP 4 — Redeploy Railway service
# ------------------------------------------------------------------
Step "Redeploying Railway or-engine"
$out = & $rlwy redeploy --service or-engine --yes 2>&1
Write-Host "    $out"

# ------------------------------------------------------------------
# STEP 5 — Vercel CLI version
# ------------------------------------------------------------------
Step "Vercel CLI version"
$vv = & $vcl --version 2>&1
Write-Host "    $vv"

# ------------------------------------------------------------------
# STEP 6 — Set Vercel env vars
# ------------------------------------------------------------------
Step "Setting Vercel env vars for $VERCEL_PROJ"

$vercelVars = @{
    "OR_ENGINE_ORIGIN"       = $OR_ORIGIN
    "OR_ENGINE_HMAC_SECRET"  = $HMAC_SECRET
    "OR_ENGINE_JWT_ISSUER"   = "ai-os-platform"
    "OR_ENGINE_JWT_AUDIENCE" = "or-engine"
}

foreach ($kv in $vercelVars.GetEnumerator()) {
    $key = $kv.Key
    $val = $kv.Value

    # Remove from all envs first (ignore not-found)
    foreach ($env in @("production","preview","development")) {
        & $vcl env rm $key $env --yes 2>&1 | Out-Null
    }

    # Add to production + preview + development
    foreach ($tgt in @("production","preview","development")) {
        Write-Host "    Adding $key → $tgt ..."
        $val | & $vcl env add $key $tgt --force 2>&1 | ForEach-Object { Write-Host "      $_" }
    }
}

# ------------------------------------------------------------------
# STEP 7 — Vercel redeploy production
# ------------------------------------------------------------------
Step "Triggering Vercel production redeploy"
$out = & $vcl deploy --prod 2>&1
$out | ForEach-Object { Write-Host "    $_" }

# ------------------------------------------------------------------
# STEP 8 — Health check
# ------------------------------------------------------------------
Step "Health check: OR-Engine Railway"
Start-Sleep -Seconds 8
$wc = [System.Net.WebClient]::new()
try {
    $live  = $wc.DownloadString("$OR_ORIGIN/health/live")
    $ready = $wc.DownloadString("$OR_ORIGIN/health/ready")
    OK "live  = $live"
    OK "ready = $ready"
} catch {
    ERR "Health check failed: $_"
}

# ------------------------------------------------------------------
# DONE
# ------------------------------------------------------------------
Write-Host "`n========================================" -ForegroundColor Green
Write-Host "  Deployment wiring complete" -ForegroundColor Green
Write-Host "  OR_ENGINE_ORIGIN = $OR_ORIGIN" -ForegroundColor Green
Write-Host "========================================`n" -ForegroundColor Green
