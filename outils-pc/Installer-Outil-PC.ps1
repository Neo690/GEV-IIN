<#
    Installe Outil Mémoire, Réseau & Système dans le profil de l'utilisateur.
    Aucun droit administrateur n'est requis ; rien n'est écrit hors de :
      - %LOCALAPPDATA%\Programs\OutilMemoire-Reseau
      - Bureau et menu Démarrer (raccourcis)
      - HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\OutilMemoireReseau
#>
[CmdletBinding()]
param([switch]$Silencieux)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms

$appName    = 'Outil Mémoire, Réseau & Système'
$appKey     = 'OutilMemoireReseau'
$version    = '2.0.0'
$sourceDir  = $PSScriptRoot
$installDir = Join-Path $env:LOCALAPPDATA ('Programs\' + $appKey)
$logPath    = Join-Path $env:TEMP 'outil-install.log'

function Write-InstallLog {
    param([string]$Message)
    try {
        $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
        Add-Content -LiteralPath $logPath -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
    } catch { }
}

function Stop-Install {
    param([string]$Message)
    Write-InstallLog ('ECHEC : ' + $Message)
    if (-not $Silencieux) {
        [void][System.Windows.Forms.MessageBox]::Show($Message, 'Installation impossible', 'OK', 'Error')
    }
    Write-Host ('ECHEC : ' + $Message)
    exit 1
}

function New-Shortcut {
    param(
        [string]$Path,
        [string]$TargetPath,
        [string]$Arguments,
        [string]$Icon,
        [string]$WorkingDirectory
    )
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($Path)
    $link.TargetPath = $TargetPath
    if ($Arguments) { $link.Arguments = $Arguments }
    if ($Icon) { $link.IconLocation = $Icon }
    if ($WorkingDirectory) { $link.WorkingDirectory = $WorkingDirectory }
    $link.Description = $appName
    $link.Save()
}

Write-InstallLog ('--- installation ' + $version + ' depuis ' + $sourceDir)

if ($PSVersionTable.PSVersion.Major -lt 5) { Stop-Install 'PowerShell 5.1 ou plus est requis.' }

$required = @(
    'OutilMemoireReseau.ps1',
    'Lancer-Outil-PC.vbs',
    'Lancer-Outil-PC.cmd',
    'Desinstaller-Outil-PC.ps1',
    'Desinstaller-Outil-PC.cmd'
)
foreach ($file in $required) {
    $full = Join-Path $sourceDir $file
    if (-not (Test-Path -LiteralPath $full)) { Stop-Install "Fichier manquant à côté de l'installateur : $file" }
}

try {
    if (-not (Test-Path -LiteralPath $installDir)) {
        New-Item -ItemType Directory -Path $installDir -Force | Out-Null
    }
    foreach ($file in $required) {
        Copy-Item -LiteralPath (Join-Path $sourceDir $file) -Destination (Join-Path $installDir $file) -Force
    }
    Write-InstallLog ('fichiers copies vers ' + $installDir)
} catch {
    Stop-Install ('Copie impossible : ' + $_.Exception.Message)
}

$exeSource = Join-Path $sourceDir 'dist\Outil-Memoire-Reseau.exe'
$exeTarget = $null
if (Test-Path -LiteralPath $exeSource) {
    try {
        $exeTarget = Join-Path $installDir 'Outil-Memoire-Reseau.exe'
        Copy-Item -LiteralPath $exeSource -Destination $exeTarget -Force
        Write-InstallLog 'executable installe'
    } catch {
        $exeTarget = $null
        Write-InstallLog ('executable non copie : ' + $_.Exception.Message)
    }
}

if ($exeTarget) {
    $target = $exeTarget
    $arguments = ''
    $icon = $exeTarget
} else {
    $target = Join-Path $env:WINDIR 'System32\wscript.exe'
    $arguments = '"' + (Join-Path $installDir 'Lancer-Outil-PC.vbs') + '"'
    $icon = (Join-Path $env:WINDIR 'System32\shell32.dll') + ',21'
}

$shortcutName = $appName + '.lnk'
$shortcutPaths = @(
    (Join-Path ([Environment]::GetFolderPath('Desktop')) $shortcutName),
    (Join-Path (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs') $shortcutName)
)
foreach ($shortcutPath in $shortcutPaths) {
    try {
        New-Shortcut -Path $shortcutPath -TargetPath $target -Arguments $arguments -Icon $icon -WorkingDirectory $installDir
        Write-InstallLog ('raccourci : ' + $shortcutPath)
    } catch {
        Write-InstallLog ('raccourci non cree (' + $shortcutPath + ') : ' + $_.Exception.Message)
    }
}

$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\' + $appKey
try {
    if (-not (Test-Path -LiteralPath $uninstallKey)) { New-Item -Path $uninstallKey -Force | Out-Null }
    $uninstallCommand = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' +
                        (Join-Path $installDir 'Desinstaller-Outil-PC.ps1') + '"'
    Set-ItemProperty -Path $uninstallKey -Name DisplayName -Value $appName
    Set-ItemProperty -Path $uninstallKey -Name DisplayVersion -Value $version
    Set-ItemProperty -Path $uninstallKey -Name Publisher -Value 'Outil local'
    Set-ItemProperty -Path $uninstallKey -Name InstallLocation -Value $installDir
    Set-ItemProperty -Path $uninstallKey -Name DisplayIcon -Value $icon
    Set-ItemProperty -Path $uninstallKey -Name UninstallString -Value $uninstallCommand
    Set-ItemProperty -Path $uninstallKey -Name NoModify -Value 1 -Type DWord
    Set-ItemProperty -Path $uninstallKey -Name NoRepair -Value 1 -Type DWord
    Write-InstallLog 'entree de desinstallation enregistree'
} catch {
    Write-InstallLog ('entree de desinstallation non ecrite : ' + $_.Exception.Message)
}

# Lancement immediat propose (jamais en mode silencieux).
$summary = @()
$summary += 'Installation terminée.'
$summary += ''
$summary += 'Dossier : ' + $installDir
$summary += 'Raccourci : Bureau et menu Démarrer'
$summary += 'Méthode : ' + $(if ($exeTarget) { 'exécutable autonome' } else { 'script + lanceur sans console' })
$summary += ''
$summary += 'Désinstallation : Paramètres > Applications, ou le raccourci « Désinstaller ».'
$summary += 'Journal : ' + $logPath
Write-InstallLog 'installation terminee'

if ($Silencieux) {
    Write-Host ($summary -join [Environment]::NewLine)
    exit 0
}

$message = ($summary -join [Environment]::NewLine) + [Environment]::NewLine + [Environment]::NewLine + 'Lancer maintenant ?'
$answer = [System.Windows.Forms.MessageBox]::Show($message, 'Outil Mémoire, Réseau & Système', 'YesNo', 'Information')
if ($answer -eq 'Yes') {
    if ($arguments) {
        Start-Process -FilePath $target -ArgumentList $arguments
    } else {
        Start-Process -FilePath $target
    }
}
exit 0
