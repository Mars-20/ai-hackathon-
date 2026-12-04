$TOKEN = $env:VERCEL_TOKEN
$TEAM_ID    = "team_D3bd9iA0h5dO63vrqKEicwnT"
$PROJECT_ID = "prj_a9CxR2RH9DrL3VDVTwXgp4TVpSH3"
$TEAM_SLUG  = "marslinomongy2020-3040s-projects"
$vcl        = "C:\Users\Marslino\AppData\Roaming\npm\vercel.cmd"
$EXA_KEY = $env:EXA_API_KEY
if (-not $TOKEN -or -not $EXA_KEY) { throw 'Set VERCEL_TOKEN and EXA_API_KEY in the environment.' }
$API        = "https://api.vercel.com"

function ApiCall($method, $path, $body = $null) {
    $wr = [System.Net.HttpWebRequest]::Create("$API$path")
    $wr.Method = $method; $wr.ContentType = "application/json"
    $wr.Headers["Authorization"] = "Bearer $TOKEN"
    if ($body) {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
        $wr.ContentLength = $bytes.Length
        $s = $wr.GetRequestStream(); $s.Write($bytes,0,$bytes.Length); $s.Close()
    } else { $wr.ContentLength = 0 }
    try {
        $resp = $wr.GetResponse()
        return (New-Object System.IO.StreamReader($resp.GetResponseStream())).ReadToEnd() | ConvertFrom-Json
    } catch [System.Net.WebException] {
        $code = [int]$_.Exception.Response.StatusCode
        $err  = (New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd()
        Write-Host "HTTP $code : $err" -ForegroundColor Red
        return $null
    }
}

# Delete existing EXA_API_KEY entries across all targets
Write-Host ">>> Removing any existing EXA_API_KEY entries..." -ForegroundColor Cyan
$existing = ApiCall "GET" "/v9/projects/$PROJECT_ID/env?teamId=$TEAM_ID"
if ($existing.envs) {
    $existing.envs | Where-Object { $_.key -eq "EXA_API_KEY" } | ForEach-Object {
        ApiCall "DELETE" "/v9/projects/$PROJECT_ID/env/$($_.id)?teamId=$TEAM_ID" | Out-Null
        Write-Host "    Deleted id=$($_.id)"
    }
}

# Set EXA_API_KEY for all three environments
Write-Host ">>> Setting EXA_API_KEY..." -ForegroundColor Cyan
$body = @{
    key    = "EXA_API_KEY"
    value  = $EXA_KEY
    type   = "plain"
    target = @("production","preview","development")
} | ConvertTo-Json -Compress

$r = ApiCall "POST" "/v9/projects/$PROJECT_ID/env?teamId=$TEAM_ID" $body
if ($r -and $r.id) {
    Write-Host "    [OK] EXA_API_KEY set (id: $($r.id))" -ForegroundColor Green
} else {
    Write-Host "    [ERR] Failed to set EXA_API_KEY" -ForegroundColor Red
    exit 1
}

# Also update local .env
$envPath = "d:\Downloads\Ai_OS\.env"
$envContent = Get-Content $envPath -Raw
if ($envContent -match "EXA_API_KEY") {
    $envContent = $envContent -replace "EXA_API_KEY=.*", "EXA_API_KEY=$EXA_KEY"
    [System.IO.File]::WriteAllText($envPath, $envContent)
} else {
    Add-Content $envPath "`nEXA_API_KEY=$EXA_KEY"
}
Write-Host "    [OK] .env updated" -ForegroundColor Green

# Redeploy production
Write-Host ">>> Triggering production redeploy..." -ForegroundColor Cyan
$env:VERCEL_TOKEN = $TOKEN
$out = & $vcl deploy --prod --token $TOKEN --scope $TEAM_SLUG 2>&1
$out | ForEach-Object { Write-Host "    $_" }

Write-Host "`n[DONE] EXA_API_KEY set and deployed." -ForegroundColor Green
