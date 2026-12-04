$vcl   = "C:\Users\Marslino\AppData\Roaming\npm\vercel.cmd"
$TOKEN = $env:VERCEL_TOKEN
if (-not $TOKEN) { throw 'Set VERCEL_TOKEN in the environment.' }
$TEAM_ID    = "team_D3bd9iA0h5dO63vrqKEicwnT"
$PROJECT_ID = "prj_a9CxR2RH9DrL3VDVTwXgp4TVpSH3"
$TEAM_SLUG  = "marslinomongy2020-3040s-projects"
$API        = "https://api.vercel.com"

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
    } else { $wr.ContentLength = 0 }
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

function UpsertEnvVar($key, $val, $targets) {
    # Fetch existing to delete first
    $existing = ApiCall "GET" "/v9/projects/$PROJECT_ID/env?teamId=$TEAM_ID"
    if ($existing -and $existing.envs) {
        foreach ($tgt in $targets) {
            $hit = $existing.envs | Where-Object { $_.key -eq $key -and $_.target -contains $tgt }
            foreach ($h in $hit) {
                ApiCall "DELETE" "/v9/projects/$PROJECT_ID/env/$($h.id)?teamId=$TEAM_ID" | Out-Null
            }
        }
    }
    $body = @{ key=$key; value=$val; type="plain"; target=$targets } | ConvertTo-Json -Compress
    $r = ApiCall "POST" "/v9/projects/$PROJECT_ID/env?teamId=$TEAM_ID" $body
    if ($r -and $r.id) { OK "$key set (id: $($r.id))" } else { ERR "$key failed" }
}

# ── 1. Verify token ──────────────────────────────────────────
Step "Verifying token"
$me = ApiCall "GET" "/v2/user"
if (-not $me) { ERR "Token invalid"; exit 1 }
OK "Authenticated: $($me.user.username)"

# ── 2. Add all missing env vars ─────────────────────────────
$targets = @("production","preview","development")

Step "Setting GEMINI model overrides"
UpsertEnvVar "GEMINI_PLANNER_MODEL"  "gemini-2.0-flash-lite" $targets
UpsertEnvVar "GEMINI_VERIFIER_MODEL" "gemini-2.0-flash-lite" $targets
UpsertEnvVar "GEMINI_GROUNDING_MODEL" "gemini-2.0-flash-lite" $targets
UpsertEnvVar "GEMINI_ASSISTANT_MODEL" "gemini-2.0-flash-lite" $targets

Step "Setting OR Engine feature flags"
UpsertEnvVar "OR_LP_ENABLED"  "true" $targets
UpsertEnvVar "OR_MIP_ENABLED" "true" $targets
UpsertEnvVar "OR_WSM_ENABLED" "true" $targets

Step "Setting EXA_API_KEY placeholder (update with real key)"
# Check if already set
$existing2 = ApiCall "GET" "/v9/projects/$PROJECT_ID/env?teamId=$TEAM_ID"
$exaExists = $existing2.envs | Where-Object { $_.key -eq "EXA_API_KEY" }
if ($exaExists) {
    OK "EXA_API_KEY already set — skipping (update manually if needed)"
} else {
    ERR "EXA_API_KEY not set — add from https://exa.ai"
}

# ── 3. Verify all OR Engine vars present ────────────────────
Step "Verifying OR Engine vars"
$check = ApiCall "GET" "/v9/projects/$PROJECT_ID/env?teamId=$TEAM_ID"
$orVars = @("OR_ENGINE_ORIGIN","OR_ENGINE_HMAC_SECRET","OR_ENGINE_JWT_ISSUER","OR_ENGINE_JWT_AUDIENCE","OR_LP_ENABLED","OR_MIP_ENABLED","OR_WSM_ENABLED")
$geminiVars = @("GEMINI_PLANNER_MODEL","GEMINI_VERIFIER_MODEL","GEMINI_GROUNDING_MODEL","GEMINI_ASSISTANT_MODEL")
foreach ($v in ($orVars + $geminiVars)) {
    $found = $check.envs | Where-Object { $_.key -eq $v }
    if ($found) { OK "$v — present" } else { ERR "$v — MISSING" }
}

# ── 4. Trigger production redeploy ──────────────────────────
Step "Triggering Vercel production redeploy"
$env:VERCEL_TOKEN = $TOKEN
$out = & $vcl deploy --prod --token $TOKEN --scope $TEAM_SLUG 2>&1
$out | ForEach-Object { Write-Host "    $_" }

Write-Host "`n========================================" -ForegroundColor Green
Write-Host "  Vercel env sync complete" -ForegroundColor Green
Write-Host "========================================`n" -ForegroundColor Green
