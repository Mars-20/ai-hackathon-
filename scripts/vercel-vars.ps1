# Vercel env vars via REST API — Personal Access Token
$VCL         = "C:\Users\Marslino\AppData\Roaming\npm\vercel.cmd"
$TOKEN       = $env:VERCEL_TOKEN  # pass via environment, never hardcode
$TEAM_SLUG   = "marslinomongy2020-3040s-projects"
$TEAM_ID     = "team_D3bd9iA0h5dO63vrqKEicwnT"
$PROJECT_ID  = "prj_a9CxR2RH9DrL3VDVTwXgp4TVpSH3"
$API         = "https://api.vercel.com"

$HMAC_SECRET = "tj2bLcNEhLyeAOlUoZ7j9jEj4eSCsZgxvihXDzAgT6F5qTQ2GlDIlaF8zGq6viAs"
$OR_ORIGIN   = "https://or-engine-production.up.railway.app"

function Step($m) { Write-Host "`n>>> $m" -ForegroundColor Cyan }
function OK($m)   { Write-Host "    [OK] $m" -ForegroundColor Green }
function ERR($m)  { Write-Host "    [ERR] $m" -ForegroundColor Red }

function ApiCall($method, $path, $body = $null) {
    $url = "$API$path"
    $wr  = [System.Net.HttpWebRequest]::Create($url)
    $wr.Method        = $method
    $wr.ContentType   = "application/json"
    $wr.Headers["Authorization"] = "Bearer $TOKEN"
    if ($body) {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
        $wr.ContentLength = $bytes.Length
        $s = $wr.GetRequestStream(); $s.Write($bytes,0,$bytes.Length); $s.Close()
    } else {
        $wr.ContentLength = 0
    }
    try {
        $resp   = $wr.GetResponse()
        $result = (New-Object System.IO.StreamReader($resp.GetResponseStream())).ReadToEnd()
        return $result | ConvertFrom-Json
    } catch [System.Net.WebException] {
        $code    = [int]$_.Exception.Response.StatusCode
        $errBody = (New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd()
        Write-Host "    HTTP $code : $errBody" -ForegroundColor Yellow
        return $null
    }
}

# ── Step 1: Verify token ──────────────────────────────────────
Step "Verifying Vercel token"
$me = ApiCall "GET" "/v2/user"
if ($me) { OK "Authenticated as: $($me.user.username) ($($me.user.email))" }
else     { ERR "Token invalid - aborting"; exit 1 }

# ── Step 2: List existing env vars ───────────────────────────
Step "Fetching existing env vars for project"
$existing = ApiCall "GET" "/v9/projects/$PROJECT_ID/env?teamId=$TEAM_ID&decrypt=false"
$existingMap = @{}
if ($existing.envs) {
    foreach ($e in $existing.envs) {
        $existingMap[$e.key + "|" + $e.target] = $e.id
    }
    OK "Found $($existing.envs.Count) existing env vars"
}

# ── Step 3: Define vars to set ───────────────────────────────
$varsToSet = @(
    @{ key="OR_ENGINE_ORIGIN";       value=$OR_ORIGIN;   targets=@("production","preview","development") }
    @{ key="OR_ENGINE_HMAC_SECRET";  value=$HMAC_SECRET; targets=@("production","preview","development") }
    @{ key="OR_ENGINE_JWT_ISSUER";   value="ai-os-platform"; targets=@("production","preview","development") }
    @{ key="OR_ENGINE_JWT_AUDIENCE"; value="or-engine";   targets=@("production","preview","development") }
)

# ── Step 4: Upsert each var ──────────────────────────────────
Step "Upserting env vars"

foreach ($v in $varsToSet) {
    $key     = $v.key
    $val     = $v.value
    $targets = $v.targets

    # Delete existing entries for this key across all targets
    foreach ($tgt in $targets) {
        $existId = $existingMap["$key|$tgt"]
        if ($existId) {
            Write-Host "    Deleting existing $key [$tgt] id=$existId ..."
            ApiCall "DELETE" "/v9/projects/$PROJECT_ID/env/$($existId)?teamId=$TEAM_ID" | Out-Null
        }
    }

    # Create new entry covering all 3 targets at once
    $body = @{
        key    = $key
        value  = $val
        type   = "plain"
        target = $targets
    } | ConvertTo-Json -Compress

    Write-Host "    Creating $key → [production, preview, development] ..."
    $r = ApiCall "POST" "/v9/projects/$PROJECT_ID/env?teamId=$TEAM_ID" $body
    if ($r) { OK "$key set (id: $($r.id))" }
    else    { ERR "$key failed" }
}

# ── Step 5: Verify ───────────────────────────────────────────
Step "Verifying env vars in Vercel"
$check = ApiCall "GET" "/v9/projects/$PROJECT_ID/env?teamId=$TEAM_ID"
$orVars = $check.envs | Where-Object { $_.key -like "OR_ENGINE*" }
foreach ($v in $orVars) {
    OK "$($v.key)  [$($v.target -join ', ')]"
}

# ── Step 6: Trigger redeploy ─────────────────────────────────
Step "Triggering Vercel production redeploy via CLI"
$env:VERCEL_TOKEN = $TOKEN
$out = & $VCL deploy --prod --token $TOKEN --scope $TEAM_SLUG 2>&1
$out | ForEach-Object { Write-Host "    $_" }

Write-Host "`n========================================" -ForegroundColor Green
Write-Host "  Vercel wiring complete!" -ForegroundColor Green
Write-Host "========================================`n" -ForegroundColor Green
