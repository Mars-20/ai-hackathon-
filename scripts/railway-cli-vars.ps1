# Use Railway CLI with --service flag explicitly
$rlwy = "C:\Users\Marslino\AppData\Roaming\npm\railway.cmd"
$env:RAILWAY_TOKEN = $env:RAILWAY_TOKEN  # pass via environment, never hardcode

$HMAC = "tj2bLcNEhLyeAOlUoZ7j9jEj4eSCsZgxvihXDzAgT6F5qTQ2GlDIlaF8zGq6viAs"

function Step($m) { Write-Host "`n>>> $m" -ForegroundColor Cyan }
function Run($cmd) {
    Write-Host "    CMD: $cmd" -ForegroundColor Gray
    $out = Invoke-Expression $cmd 2>&1
    $out | ForEach-Object { Write-Host "    $_" }
    return $out
}

# List all services to get the exact name
Step "Listing Railway services"
Run "& `"$rlwy`" service list 2>&1"

# Set vars with --service flag
Step "Setting OR_ENGINE_HMAC_SECRET"
Run "& `"$rlwy`" variables set `"OR_ENGINE_HMAC_SECRET=$HMAC`" --service `"or-engine`" 2>&1"

Step "Setting OR_ENGINE_JWT_ISSUER"
Run "& `"$rlwy`" variables set `"OR_ENGINE_JWT_ISSUER=ai-os-platform`" --service `"or-engine`" 2>&1"

Step "Setting OR_ENGINE_JWT_AUDIENCE"
Run "& `"$rlwy`" variables set `"OR_ENGINE_JWT_AUDIENCE=or-engine`" --service `"or-engine`" 2>&1"

# Verify
Step "Verifying variables"
Run "& `"$rlwy`" variables --service `"or-engine`" 2>&1"

# Redeploy
Step "Redeploying or-engine"
Run "& `"$rlwy`" redeploy --service `"or-engine`" --yes 2>&1"

Write-Host "`n>>> Railway vars + redeploy done." -ForegroundColor Green
