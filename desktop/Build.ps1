# Build in Windows PowerShell 5.1 or PowerShell 7 from the project checkout.
[CmdletBinding()]
param([switch]$WithTests, [switch]$HostOnly)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$cache = Join-Path $root '.cache\desktop-sdk'
$build = Join-Path $root '.cache\desktop-build'
$payload = Join-Path $build 'payload'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$oldTemp = $env:TEMP
$oldTmp = $env:TMP

function Expand-VerifiedTool([string]$Archive,[string]$Url,[string]$Sha256,[string]$Folder,[string]$Marker) {
    $file = Join-Path $cache $Archive
    $dest = Join-Path $cache $Folder
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) {
        Invoke-WebRequest -Uri $Url -OutFile $file -UseBasicParsing
    }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Sha256) {
        throw "Unexpected SHA256 for $file"
    }
    if (!(Test-Path -LiteralPath (Join-Path $dest $Marker) -PathType Leaf)) {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($file, $dest)
    }
    return $dest
}
function Invoke-CheckedProgram([string]$Path, [string[]]$Parameters) {
    & $Path @Parameters | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "$Path exited with code $LASTEXITCODE." }
}
Push-Location -LiteralPath $root
try {
    $null=New-Item -Path $cache,$build,$payload,(Join-Path $build 'tmp'),(Join-Path $payload 'licenses') -ItemType Directory -Force
    $env:TMP = $env:TEMP = Join-Path $build 'tmp'
    $sdk = Expand-VerifiedTool 'Microsoft.Web.WebView2.1.0.4402.50.nupkg' `
        'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg' `
        'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B' 'webview2' 'lib\net462\Microsoft.Web.WebView2.Core.dll'
    foreach ($lib in @('lib\net462\Microsoft.Web.WebView2.Core.dll','lib\net462\Microsoft.Web.WebView2.WinForms.dll','runtimes\win-x64\native\WebView2Loader.dll')) {
        Copy-Item -LiteralPath (Join-Path $sdk $lib) -Destination $payload -Force
    }
    Copy-Item -LiteralPath 'desktop\app.config' -Destination (Join-Path $payload 'COS(T).exe.config') -Force
    Copy-Item -LiteralPath 'assets\OFL.txt','assets\NOTICES.txt' -Destination (Join-Path $payload 'licenses') -Force
    foreach ($name in 'LICENSE.txt','NOTICE.txt') {
        Copy-Item -LiteralPath (Join-Path $sdk $name) -Destination (Join-Path $payload "licenses\WebView2-$name") -Force
    }
    $companion = Join-Path $build 'Companion.js'
    Invoke-CheckedProgram 'node.exe' @('desktop\MakeLessons.mjs', $companion)
    $icon = Join-Path $build 'COST.ico'
    Copy-Item -LiteralPath 'assets\cost-icon.ico' -Destination $icon -Force
    $hostExe = Join-Path $payload 'COS(T).exe'
    $compile = @(
        '/nologo','/codepage:65001','/optimize+','/platform:x64','/target:winexe',
        '/r:System.Drawing.dll','/r:System.Windows.Forms.dll','/r:System.Core.dll',
        "/r:$payload\Microsoft.Web.WebView2.Core.dll","/r:$payload\Microsoft.Web.WebView2.WinForms.dll",
        '/win32manifest:desktop\Windows.manifest',"/win32icon:$icon",
        "/resource:$companion,Companion.js",'/resource:dist\index.html,Lab.html'
    )
    Invoke-CheckedProgram $csc ($compile + @("/out:$hostExe",'desktop\Host.cs'))
    if ($WithTests) { & (Join-Path $PSScriptRoot 'Test.ps1') }
    if ($HostOnly) { return }
    $wix = Expand-VerifiedTool 'wix314-binaries.zip' `
        'https://github.com/wixtoolset/wix3/releases/download/wix3141rtm/wix314-binaries.zip' `
        '6AC824E1642D6F7277D0ED7EA09411A508F6116BA6FAE0AA5F2C7DAA2FF43D31' 'wix314' 'light.exe'
    $obj = Join-Path $build 'Product.wixobj'
    $msi = Join-Path $root 'COST-Setup.msi'
    $extension = Join-Path $wix 'WixUIExtension.dll'
    Invoke-CheckedProgram (Join-Path $wix 'candle.exe') @('-nologo','-arch','x64',"-dPayload=$payload",'-ext',$extension,'-out',$obj,'desktop\Product.wxs')
    Invoke-CheckedProgram (Join-Path $wix 'light.exe') @('-nologo','-spdb','-cultures:zh-CN','-ext',$extension,'-out',$msi,$obj)
    Get-FileHash -LiteralPath $hostExe,$msi -Algorithm SHA256 | Format-List
} finally {
    Pop-Location
    $env:TEMP = $oldTemp
    $env:TMP = $oldTmp
}
