<#
    Désinstalle Outil Mémoire, Réseau & Système du profil de l'utilisateur.
    Les réglages (seuil mémoire, intervalle) et l'historique des speedtests
    ne sont supprimés que si vous le demandez explicitement.
#>
[CmdletBinding()]
param([switch]$Silencieux)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms

$appName    = 'Outil Mémoire, Réseau & Système'
$appKey     = 'OutilMemoireReseau'
$installDir = Join-Path $env:LOCALAPPDATA ('Programs\' + $appKey)
$configDir  = Join-Path $env:LOCALAPPDATA $appKey
$historyDir = Join-Path $env:APPDATA $appKey
$logPath    = Join-Path $env:TEMP 'outil-install.log'

function Write-InstallLog {
    param([string]$Message)
    try {
        $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
        Add-Content -LiteralPath $logPath -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
    } catch { }
}

Write-InstallLog '--- desinstallation demandee'

if (-not $Silencieux) {
    $confirm = [System.Windows.Forms.MessageBox]::Show(
        "Désinstaller « $appName » ?`n`nDossier : $installDir",
        'Désinstallation', 'YesNo', 'Question')
    if ($confirm -ne 'Yes') { exit 0 }
}

# Sécurité : on ne supprime que notre propre dossier.
if (-not ($installDir -like ('*\' + $appKey))) {
    Write-InstallLog 'chemin inattendu, arret'
    exit 1
}

$shortcutName = $appName + '.lnk'
$shortcuts = @(
    (Join-Path ([Environment]::GetFolderPath('Desktop')) $shortcutName),
    (Join-Path (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs') $shortcutName)
)
foreach ($shortcut in $shortcuts) {
    try {
        if (Test-Path -LiteralPath $shortcut) {
            Remove-Item -LiteralPath $shortcut -Force -ErrorAction Stop
            Write-InstallLog ('raccourci supprime : ' + $shortcut)
        }
    } catch {
        Write-InstallLog ('raccourci non supprime : ' + $_.Exception.Message)
    }
}

$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\' + $appKey
try {
    if (Test-Path -LiteralPath $uninstallKey) {
        Remove-Item -LiteralPath $uninstallKey -Recurse -Force -ErrorAction Stop
        Write-InstallLog 'cle de desinstallation supprimee'
    }
} catch {
    Write-InstallLog ('cle non supprimee : ' + $_.Exception.Message)
}

try {
    if (Test-Path -LiteralPath $installDir) {
        foreach ($item in (Get-ChildItem -LiteralPath $installDir -Force -ErrorAction SilentlyContinue)) {
            Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction SilentlyContinue
        }
        Remove-Item -LiteralPath $installDir -Recurse -Force -ErrorAction SilentlyContinue
        Write-InstallLog 'dossier d installation supprime'
    }
} catch {
    Write-InstallLog ('dossier partiellement supprime : ' + $_.Exception.Message)
}

# Réglages et historique : uniquement sur demande.
$dataRemoved = $false
if (-not $Silencieux) {
    $answer = [System.Windows.Forms.MessageBox]::Show(
        "Supprimer aussi les réglages et l'historique des speedtests ?`n`n$configDir`n$historyDir",
        'Données personnelles', 'YesNo', 'Question')
    if ($answer -eq 'Yes') {
        foreach ($path in @($configDir, $historyDir)) {
            try {
                if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue }
            } catch { }
        }
        $dataRemoved = $true
    }
}

Write-InstallLog 'desinstallation terminee'

if ($Silencieux) {
    Write-Host 'Désinstallation terminée.'
    exit 0
}

$summary = 'Désinstallation terminée.'
if (-not $dataRemoved) {
    $summary += [Environment]::NewLine + [Environment]::NewLine +
                'Les réglages et l''historique ont été conservés dans :' + [Environment]::NewLine +
                $configDir + [Environment]::NewLine + $historyDir
}
[void][System.Windows.Forms.MessageBox]::Show($summary, 'Outil Mémoire, Réseau & Système', 'OK', 'Information')
exit 0
