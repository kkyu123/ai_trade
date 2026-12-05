# Read the workstation's fixed public watchlist, then run the shared signal rules.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$targets = [ordered]@{
    'XAUUSDT:hours' = 'https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=1h&limit=26'
    'XAUUSDT:mark' = 'https://fapi.binance.com/fapi/v1/premiumIndex?symbol=XAUUSDT'
}
foreach ($symbol in @('NVDA','AMD','AVGO','GOOGL','SOXX')) {
    $targets[$symbol] = "https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=5m&range=5d&includePrePost=false"
}
$snapshot = [ordered]@{}
foreach ($name in $targets.Keys) {
    $requestedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri $targets[$name] -TimeoutSec 8 -MaximumRedirection 0 -UserAgent 'Mozilla/5.0' -Headers @{ Accept = 'application/json' } -ErrorAction Stop
        $snapshot[$name] = @{ requestedAt = $requestedAt; body = [string]$response.Content }
    } catch {
        $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
        $snapshot[$name] = @{ requestedAt = $requestedAt; error = $(if($status){"HTTP $status"}else{'network or timeout'}) }
    }
}
$snapshot | ConvertTo-Json -Depth 5 -Compress | & node (Join-Path $PSScriptRoot 'market-scan.mjs')
exit $LASTEXITCODE
