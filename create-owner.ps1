$ErrorActionPreference = "Stop"

$appFile = Join-Path $PSScriptRoot "js\app.js"

if (-not (Test-Path $appFile)) {
    throw "Cannot find js\app.js. Check the project folder."
}

$content = Get-Content $appFile -Raw

if ($content -notmatch 'https://[^"]+\.supabase\.co') {
    throw "Could not find the Supabase URL in app.js."
}

if ($content -notmatch 'sb_publishable_[A-Za-z0-9_-]+') {
    throw "Could not find the Supabase publishable key in app.js."
}

$url = [regex]::Match($content, 'https://[^\s"]+\.supabase\.co').Value
$key = [regex]::Match($content, 'sb_publishable_[A-Za-z0-9_-]+').Value

$secureSetupKey = Read-Host "Enter your OWNER_SETUP_KEY" -AsSecureString
$securePassword = Read-Host "Create the administrator password" -AsSecureString
$confirmPassword = Read-Host "Enter the password again" -AsSecureString

$bstrSetup = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureSetupKey)
$bstr1 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
$bstr2 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($confirmPassword)

try {
    $setupKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstrSetup)
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr1)
    $confirmation = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr2)

    if ($password -cne $confirmation) {
        throw "The passwords do not match."
    }

    if ($password.Length -lt 10 -or $password.Length -gt 256 -or
        $password -cnotmatch '[A-Z]' -or
        $password -cnotmatch '[a-z]' -or
        $password -notmatch '[0-9]') {
        throw "Password must be at least 10 characters, at most 256 characters, and include uppercase, lowercase, and a number."
    }

    $body = @{
        action = "owner-setup"
        setup_key = $setupKey
        name = "JOAT Post Portal"
        ref = "JOAT-OWNER"
        password = $password
    } | ConvertTo-Json

    try { $response = Invoke-RestMethod `
        -Uri "$url/functions/v1/joat-auth" `
        -Method Post `
        -Headers @{ apikey = $key } `
        -ContentType "application/json" `
        -Body $body

    $response | ConvertTo-Json -Depth 5 } catch { $r = $_.Exception.Response; if ($r) { $reader = New-Object System.IO.StreamReader($r.GetResponseStream()); Write-Host "SERVER RESPONSE:" $reader.ReadToEnd() } else { throw } }
}
finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstrSetup)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr1)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr2)
    $password = $null
    $confirmation = $null
    $body = $null
    $setupKey = $null
    $secureSetupKey = $null
}

