# Railway env vars via GraphQL API — project token with explicit project/service IDs
# Obtained from: railway status output
# Project ID:    935bff14-c28e-440f-8e81-7851b7421fe6
# Environment:   production  c4ac1261-4909-4afc-9055-926f9a15d02c

$TOKEN      = $env:RAILWAY_TOKEN  # pass via environment, never hardcode
$API        = "https://backboard.railway.app/graphql/v2"
$PROJECT_ID = "935bff14-c28e-440f-8e81-7851b7421fe6"
$ENV_ID     = "c4ac1261-4909-4afc-9055-926f9a15d02c"

$HMAC_SECRET   = "tj2bLcNEhLyeAOlUoZ7j9jEj4eSCsZgxvihXDzAgT6F5qTQ2GlDIlaF8zGq6viAs"

function GQL($query, $vars) {
    $body = @{ query = $query; variables = $vars } | ConvertTo-Json -Depth 10 -Compress
    $r = [System.Net.HttpWebRequest]::Create($API)
    $r.Method = "POST"; $r.ContentType = "application/json"
    $r.Headers["Authorization"] = "Bearer $TOKEN"
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
    $r.ContentLength = $bytes.Length
    $s = $r.GetRequestStream(); $s.Write($bytes,0,$bytes.Length); $s.Close()
    try {
        $resp = $r.GetResponse()
        $result = (New-Object System.IO.StreamReader($resp.GetResponseStream())).ReadToEnd()
        return $result | ConvertFrom-Json
    } catch [System.Net.WebException] {
        $errBody = (New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd()
        Write-Host "GQL Error HTTP $([int]$_.Exception.Response.StatusCode): $errBody" -ForegroundColor Red
        return $null
    }
}

# --- Step 1: Get service ID ---
Write-Host "`n>>> Getting service ID for or-engine..." -ForegroundColor Cyan
$q_services = @"
query GetServices(`$projectId: String!) {
  project(id: `$projectId) {
    services {
      edges {
        node {
          id
          name
        }
      }
    }
  }
}
"@
$resp = GQL $q_services @{ projectId = $PROJECT_ID }
if (-not $resp) { Write-Host "Failed to fetch services" -ForegroundColor Red; exit 1 }
$services = $resp.data.project.services.edges
$services | ForEach-Object { Write-Host "  Service: $($_.node.name) = $($_.node.id)" }
$svcId = ($services | Where-Object { $_.node.name -eq "or-engine" }).node.id
if (-not $svcId) { Write-Host "or-engine service not found!" -ForegroundColor Red; exit 1 }
Write-Host "  Found service ID: $svcId" -ForegroundColor Green

# --- Step 2: Set env vars via variableCollectionUpsert ---
Write-Host "`n>>> Setting environment variables on or-engine..." -ForegroundColor Cyan

$mutation = @"
mutation UpsertVars(`$input: VariableCollectionUpsertInput!) {
  variableCollectionUpsert(input: `$input)
}
"@

$vars = @{
    input = @{
        projectId     = $PROJECT_ID
        environmentId = $ENV_ID
        serviceId     = $svcId
        variables     = @{
            OR_ENGINE_HMAC_SECRET  = $HMAC_SECRET
            OR_ENGINE_JWT_ISSUER   = "ai-os-platform"
            OR_ENGINE_JWT_AUDIENCE = "or-engine"
        }
    }
}

$result = GQL $mutation $vars
if ($result.errors) {
    Write-Host "  Errors: $($result.errors | ConvertTo-Json)" -ForegroundColor Red
} else {
    Write-Host "  Variables set successfully!" -ForegroundColor Green
    Write-Host "  Result: $($result.data.variableCollectionUpsert)"
}

# --- Step 3: Trigger redeploy ---
Write-Host "`n>>> Triggering redeploy of or-engine..." -ForegroundColor Cyan

$redeploy_mutation = @"
mutation Redeploy(`$serviceId: String!, `$environmentId: String!) {
  serviceInstanceRedeploy(serviceId: `$serviceId, environmentId: `$environmentId)
}
"@

$redeploy_vars = @{
    serviceId     = $svcId
    environmentId = $ENV_ID
}

$rr = GQL $redeploy_mutation $redeploy_vars
if ($rr.errors) {
    Write-Host "  Redeploy errors: $($rr.errors | ConvertTo-Json -Depth 3)" -ForegroundColor Red
} else {
    Write-Host "  Redeploy triggered!" -ForegroundColor Green
}

Write-Host "`n>>> Railway done." -ForegroundColor Green
