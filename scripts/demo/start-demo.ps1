<#
.SYNOPSIS
  Starts everything the recorded demo needs, in one command.

.DESCRIPTION
  1. Builds the jars and the simulator tools (Gradle skips what is up to date).
  2. Starts PostgreSQL, Redis and RabbitMQ with Docker.
  3. Starts the edge stack (turnstile, user-qr, gate-station, identity on profile "local") with
     scripts/dev/local-stack.ps1, then runs attendance on its default profile so that every scan
     is stored in PostgreSQL and its events reach RabbitMQ.
  4. Starts reporting, hr-integration and audit-admin on their default profile (PostgreSQL,
     RabbitMQ, JWT).
  5. Starts the employee app (:5174) and the web portal (:5173).

    pwsh scripts/demo/start-demo.ps1          # start
    pwsh scripts/demo/start-demo.ps1 -Clean   # start on empty databases: DELETES this project's Docker volumes (dev data only)
    pwsh scripts/demo/start-demo.ps1 -Stop    # stop the services and apps (Docker keeps running)

  Logs go to .local\demo-*.log. State of user-qr and gate-station is in memory: run -Stop then
  start again for a clean demo.
#>
param([switch]$Stop, [switch]$Clean)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Run = Join-Path $Root '.local'
New-Item -ItemType Directory -Force $Run | Out-Null
$Version = '0.1.0-SNAPSHOT'

$Central = @(
  @{ Name = 'attendance';     Port = 8082; Jar = "services\attendance\build\libs\attendance-$Version.jar" },
  @{ Name = 'reporting';      Port = 8084; Jar = "services\reporting\build\libs\reporting-$Version.jar" },
  @{ Name = 'hr-integration'; Port = 8085; Jar = "services\hr-integration\build\libs\hr-integration-$Version.jar" },
  @{ Name = 'audit-admin';    Port = 8086; Jar = "services\audit-admin\build\libs\audit-admin-$Version.jar" }
)
$Apps = @(
  @{ Name = 'employee-app'; Port = 5174; Dir = 'apps\employee-app' },
  @{ Name = 'web-portal';   Port = 5173; Dir = 'apps\web-portal' }
)

# Gradle 8.11 and the services need Java 21. Use JAVA_HOME if it is a 21, else a JDK 21 that an IDE
# downloaded into ~/.jdks; every child process (Gradle, local-stack.ps1, the jars) inherits it.
if (-not ($env:JAVA_HOME -and (Split-Path $env:JAVA_HOME -Leaf) -match '21')) {
  $jdk21 = Get-ChildItem (Join-Path $HOME '.jdks') -Directory -Filter '*21*' -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | Select-Object -First 1
  if ($jdk21) { $env:JAVA_HOME = $jdk21.FullName; Write-Host "using Java 21 from $($jdk21.FullName)" }
  else { Write-Warning 'no JDK 21 found: set JAVA_HOME to a Java 21 install' }
}

function Get-Java { if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin\java.exe' } else { 'java' } }
function Test-Port([int]$Port) { [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) }

# Stops the process listening on a port, but only if it is Java or Node: never something unrelated.
function Stop-Port([int]$Port) {
  $owner = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty OwningProcess
  if (-not $owner) { return }
  $p = Get-Process -Id $owner -ErrorAction SilentlyContinue
  if ($p -and ($p.ProcessName -like 'java*' -or $p.ProcessName -like 'node*')) {
    Stop-Process -Id $owner -Force
    $deadline = (Get-Date).AddSeconds(20)
    while ((Test-Port $Port) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 300 }
  } else {
    Write-Warning "port $Port is held by '$($p.ProcessName)', left alone"
  }
}

function Wait-Port([int]$Port, [string]$Name, [string]$Log) {
  $deadline = (Get-Date).AddSeconds(120)
  while (-not (Test-Port $Port)) {
    if ((Get-Date) -gt $deadline) { throw "$Name did not start; see $Log" }
    Start-Sleep -Milliseconds 500
  }
  Write-Host "  $Name up on :$Port"
}

# Starts a command detached, its output in a log, with SPRING_PROFILES_ACTIVE cleared (default profile).
function Start-Detached([string]$Name, [string]$CommandLine, [string]$WorkDir) {
  $log = Join-Path $Run "demo-$Name.log"
  $saved = [Environment]::GetEnvironmentVariable('SPRING_PROFILES_ACTIVE')
  [Environment]::SetEnvironmentVariable('SPRING_PROFILES_ACTIVE', $null)
  try {
    # cmd strips the outer pair of quotes, so wrap the whole line once more to keep the inner ones.
    Start-Process cmd.exe -ArgumentList "/c `"$CommandLine > `"$log`" 2>&1`"" -WorkingDirectory $WorkDir -WindowStyle Hidden | Out-Null
  } finally {
    [Environment]::SetEnvironmentVariable('SPRING_PROFILES_ACTIVE', $saved)
  }
  return $log
}

if ($Stop) {
  foreach ($a in $Apps) { Stop-Port $a.Port }
  foreach ($s in $Central) { Stop-Port $s.Port }
  & pwsh -NoProfile -File (Join-Path $Root 'scripts\dev\local-stack.ps1') stop
  Write-Host 'demo stopped (Docker keeps running: docker compose -f docker/docker-compose.yml down)'
  return
}

Write-Host '1/5 building jars and simulator tools ...'
Push-Location $Root
try {
  & .\gradlew.bat -q `
    :services:gate-station:bootJar :services:attendance:bootJar :services:user-qr:bootJar `
    :services:identity:bootJar :services:reporting:bootJar :services:hr-integration:bootJar `
    :services:audit-admin:bootJar :simulators:turnstile-simulator:bootJar `
    :simulators:device-simulator:installDist :simulators:kiosk-simulator:installDist
  if ($LASTEXITCODE -ne 0) { throw 'gradle build failed' }
} finally { Pop-Location }

$compose = Join-Path $Root 'docker\docker-compose.yml'
if ($Clean) {
  # Old scans and alerts from earlier trials would clutter the recording. The services hold
  # connections to these databases, so stop them first, then drop the volumes of this compose file.
  Write-Host 'clean start: stopping services and deleting the demo databases ...'
  foreach ($a in $Apps) { Stop-Port $a.Port }
  foreach ($s in $Central) { Stop-Port $s.Port }
  & pwsh -NoProfile -File (Join-Path $Root 'scripts\dev\local-stack.ps1') stop
  & docker compose -f $compose down -v
  if ($LASTEXITCODE -ne 0) { throw 'docker compose down failed' }
}

Write-Host '2/5 starting PostgreSQL, Redis, RabbitMQ ...'
& docker compose -f $compose up -d --wait
if ($LASTEXITCODE -ne 0) { throw 'docker compose failed' }

Write-Host '3/5 starting the edge stack ...'
& pwsh -NoProfile -File (Join-Path $Root 'scripts\dev\local-stack.ps1') start
if ($LASTEXITCODE -ne 0) { throw 'local stack failed' }

Write-Host '4/5 starting attendance (PostgreSQL + RabbitMQ) and the central services ...'
foreach ($s in $Central) {
  Stop-Port $s.Port
  $log = Start-Detached $s.Name "`"$(Get-Java)`" -jar `"$(Join-Path $Root $s.Jar)`"" $Root
  Wait-Port $s.Port $s.Name $log
}

Write-Host '5/5 starting the employee app and the web portal ...'
foreach ($a in $Apps) {
  if (Test-Port $a.Port) { Write-Host "  $($a.Name) already on :$($a.Port)"; continue }
  $log = Start-Detached $a.Name 'npm run dev' (Join-Path $Root $a.Dir)
  Wait-Port $a.Port $a.Name $log
}

Write-Host ''
Write-Host 'Ready.'
Write-Host '  App nhan vien : http://localhost:5174        (nv001 / dev-only-change-me)'
Write-Host '  Kiosk         : http://localhost:5174/kiosk'
Write-Host '  Web portal    : http://localhost:5173        (supervisor1, hr1, admin1, exec1 / dev-only-change-me)'
Write-Host '  Ma TOTP       : node scripts/demo/totp.mjs hr1   (hoac admin1)'
Write-Host '  RabbitMQ      : http://localhost:15672        (tmc / tmc)'
