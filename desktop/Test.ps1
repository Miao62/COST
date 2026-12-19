# Isolated test build. -Installed uses the registered copy of COS(T).exe and its private libraries.
[CmdletBinding()]
param([switch]$Installed, [switch]$CourseOnly)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=Split-Path -Parent $PSScriptRoot
$build=Join-Path $root '.cache\desktop-build'
$probe=Join-Path $build 'probe'
$worker=Join-Path $probe 'Probe.exe'
$payload=Join-Path $build 'payload'
$source=$payload
if($Installed){
    $source=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\COST'
    $msi=New-Object -ComObject WindowsInstaller.Installer
    if ($msi.ProductState('{04C19CAE-5001-49DD-9382-DA344C8767BB}') -ne 5) { throw 'COS(T) 1.0.1 is not registered' }
    $wsh=New-Object -ComObject WScript.Shell
    foreach($folder in 'Programs','DesktopDirectory'){
        $link=Join-Path ([Environment]::GetFolderPath($folder)) 'COS(T).lnk'
        if(!(Test-Path -LiteralPath $link -PathType Leaf)){ throw "Missing $link" }
        $shortcut=$wsh.CreateShortcut($link)
        if($shortcut.TargetPath -ne (Join-Path $source 'COS(T).exe') -or $shortcut.Arguments -ne '' -or $shortcut.WorkingDirectory.TrimEnd('\') -ne $source) {
            throw "Incorrect shortcut $link"
        }
    }
    Write-Output 'Verified per-user registration and two shortcuts'
}
$null=New-Item -Path $probe -ItemType Directory -Force
foreach($file in 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','COS(T).exe','COS(T).exe.config'){
    $from=Join-Path $source $file
    $to=Join-Path $probe $file
    if ($file -eq 'COS(T).exe.config') { $to=Join-Path $probe 'Probe.exe.config' }
    Copy-Item -LiteralPath $from -Destination $to -Force
    if((Get-FileHash -LiteralPath $from).Hash -ne (Get-FileHash -LiteralPath $to).Hash) {throw "Copy differs $file"}
    if($Installed -and (Test-Path -LiteralPath (Join-Path $payload $file))){
        if((Get-FileHash -LiteralPath $from).Hash -ne (Get-FileHash -LiteralPath (Join-Path $payload $file)).Hash) {throw "Build differs $file"}
    }
}
Write-Output ("EXE SHA256 "+(Get-FileHash -LiteralPath (Join-Path $source 'COS(T).exe')).Hash)
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$compile=@('/nologo','/codepage:65001','/optimize+','/target:winexe','/platform:x64',
    '/r:System.Drawing.dll','/r:System.Core.dll','/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll',
    "/r:$probe\COS(T).exe","/r:$probe\Microsoft.Web.WebView2.Core.dll","/r:$probe\Microsoft.Web.WebView2.WinForms.dll",
    "/win32manifest:$PSScriptRoot\Windows.manifest","/out:$worker","$PSScriptRoot\Probe.cs")
& $csc @compile
if($LASTEXITCODE -ne 0){ throw 'Probe compiler failed' }
$run=Join-Path $build ('check-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
$null=New-Item -Path $run -ItemType Directory
$log=Join-Path $run 'run.log'
Write-Output $run
$evidence=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'docs\ui-results.json') | ConvertFrom-Json
$evidence.browser.tested | Select-Object id,tick,frames | ConvertTo-Json -Compress | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $run 'course.json')
$modes=@('launch','resume','course')
if ($CourseOnly) { $modes=@('course') }
foreach ($mode in $modes) {
    $process = Start-Process -FilePath $worker -WorkingDirectory $build -ArgumentList @(('"{0}"' -f $run),$mode) -WindowStyle Hidden -PassThru -Wait
    $trace = Get-Content -LiteralPath $log -Encoding UTF8
    if ($process.ExitCode -ne 0) {
        $trace | Where-Object { $_ -match '^(launch|resume|course)' } | Select-Object -Last 12
        throw "$mode test failed with code $($process.ExitCode)"
    }
    $trace | Where-Object { $_ -like "$mode *" -and $_ -notmatch ' PASS ' }
    Start-Sleep -Milliseconds 800
}
Write-Output ('Desktop tests passed: '+@($trace | Where-Object { $_ -match ' PASS ' }).Count)
