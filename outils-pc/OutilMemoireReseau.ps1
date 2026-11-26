<#
    Outil Mémoire, Réseau & Système
    Reconstruction complète — Windows PowerShell 5.1 (Windows 10 / 11)

    Interface  : double-clic sur Lancer-Outil-PC.vbs
    Sans UI    : powershell -ExecutionPolicy Bypass -File OutilMemoireReseau.ps1 -SelfTest
                 ... -PurgeStandby
                 ... -SetDns cloudflare | quad9 | auto
                 ... -SetIPv6 off | on
                 ... -PrivateMode
#>

param(
    [switch]$SelfTest,
    [switch]$PurgeStandby,
    [string]$SetDns,
    [string]$SetIPv6,
    [switch]$PrivateMode
)

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

# ---------------------------------------------------------------------------
#  Code natif (psapi, advapi32, ntdll, wininet)
# ---------------------------------------------------------------------------
$nativeSource = @'
using System;
using System.Runtime.InteropServices;

public static class MemTool
{
    [StructLayout(LayoutKind.Sequential)]
    public struct LUID { public uint LowPart; public int HighPart; }

    [StructLayout(LayoutKind.Sequential)]
    public struct TOKEN_PRIVILEGES
    {
        public uint PrivilegeCount;
        public LUID Luid;
        public uint Attributes;
    }

    [DllImport("psapi.dll", SetLastError = true)]
    public static extern bool EmptyWorkingSet(IntPtr hProcess);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool OpenProcessToken(IntPtr processHandle, uint desiredAccess, out IntPtr tokenHandle);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool LookupPrivilegeValue(string systemName, string name, out LUID luid);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool AdjustTokenPrivileges(IntPtr tokenHandle, bool disableAllPrivileges, ref TOKEN_PRIVILEGES newState, uint bufferLength, IntPtr previousState, IntPtr returnLength);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("ntdll.dll")]
    private static extern int NtSetSystemInformation(int systemInformationClass, ref int systemInformation, int systemInformationLength);

    [DllImport("wininet.dll", SetLastError = true)]
    public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);

    public static bool PurgeStandbyList()
    {
        IntPtr token;
        if (!OpenProcessToken(GetCurrentProcess(), 0x0028, out token)) return false;

        LUID luid;
        if (!LookupPrivilegeValue(null, "SeProfileSingleProcessPrivilege", out luid))
        {
            CloseHandle(token);
            return false;
        }

        TOKEN_PRIVILEGES tp = new TOKEN_PRIVILEGES();
        tp.PrivilegeCount = 1;
        tp.Luid = luid;
        tp.Attributes = 0x0002;

        bool adjusted = AdjustTokenPrivileges(token, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero);
        CloseHandle(token);
        if (!adjusted) return false;

        int command = 4;
        return NtSetSystemInformation(0x50, ref command, 4) == 0;
    }

    public static void RefreshProxySettings()
    {
        InternetSetOption(IntPtr.Zero, 39, IntPtr.Zero, 0);
        InternetSetOption(IntPtr.Zero, 37, IntPtr.Zero, 0);
    }
}
'@

Add-Type -TypeDefinition $nativeSource -Language CSharp

$script:proxyKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$script:isAdmin = $false
$script:logFile = Join-Path $env:TEMP 'outil-memoire-reseau.log'

function Write-ToolLog {
    param([string]$Message)
    try {
        $line = '{0} : {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
        Add-Content -LiteralPath $script:logFile -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
    } catch { }
}

function Test-IsAdmin {
    if ($script:isAdmin) { return $true }
    try {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object Security.Principal.WindowsPrincipal($identity)
        $script:isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch {
        $script:isAdmin = $false
    }
    return $script:isAdmin
}

# ---------------------------------------------------------------------------
#  Mémoire
# ---------------------------------------------------------------------------
function Get-MemorySnapshot {
    $os = Get-CimInstance -ClassName Win32_OperatingSystem
    $totalKb = [double]$os.TotalVisibleMemorySize
    $freeKb = [double]$os.FreePhysicalMemory
    $usedKb = $totalKb - $freeKb
    $commitKb = [double]$os.TotalVirtualMemorySize - [double]$os.FreeVirtualMemory
    $percent = 0
    if ($totalKb -gt 0) { $percent = [math]::Round(($usedKb / $totalKb) * 100, 1) }
    return [pscustomobject]@{
        TotalMb  = [math]::Round($totalKb / 1024, 0)
        UsedMb   = [math]::Round($usedKb / 1024, 0)
        FreeMb   = [math]::Round($freeKb / 1024, 0)
        CommitMb = [math]::Round($commitKb / 1024, 0)
        Percent  = $percent
    }
}

function Get-TopProcesses {
    param([int]$Count = 40)
    Get-Process -ErrorAction SilentlyContinue |
        Where-Object { $_.WorkingSet64 -gt 0 } |
        Sort-Object WorkingSet64 -Descending |
        Select-Object -First $Count |
        ForEach-Object {
            [pscustomobject]@{
                Name   = $_.ProcessName
                Id     = $_.Id
                Memory = [math]::Round($_.WorkingSet64 / 1MB, 1)
            }
        }
}

function Invoke-WorkingSetTrim {
    $before = (Get-MemorySnapshot).FreeMb
    $done = 0
    foreach ($process in (Get-Process -ErrorAction SilentlyContinue)) {
        try {
            $handle = $process.Handle
            if ($handle -ne [IntPtr]::Zero) {
                if ([MemTool]::EmptyWorkingSet($handle)) { $done++ }
            }
        } catch { }
    }
    $after = (Get-MemorySnapshot).FreeMb
    return [pscustomobject]@{
        Processes = $done
        FreedMb   = [math]::Round($after - $before, 0)
    }
}

# ---------------------------------------------------------------------------
#  Système
# ---------------------------------------------------------------------------
function Get-SystemSnapshot {
    $os = Get-CimInstance -ClassName Win32_OperatingSystem
    $cpuLoad = 0
    try {
        $sample = Get-CimInstance -ClassName Win32_Processor -ErrorAction Stop
        $avg = ($sample | Measure-Object -Property LoadPercentage -Average).Average
        if ($null -ne $avg) { $cpuLoad = $avg }
    } catch { }
    $disk = Get-CimInstance -ClassName Win32_LogicalDisk -Filter "DeviceID='C:'" -ErrorAction SilentlyContinue
    $uptime = (Get-Date) - $os.LastBootUpTime
    $freeGb = 0
    $totalGb = 0
    if ($disk) {
        $freeGb = [math]::Round($disk.FreeSpace / 1GB, 1)
        $totalGb = [math]::Round($disk.Size / 1GB, 0)
    }
    return [pscustomobject]@{
        Cpu         = [math]::Round($cpuLoad, 0)
        DiskFreeGb  = $freeGb
        DiskTotalGb = $totalGb
        Uptime      = ('{0} j {1:D2}:{2:D2}' -f [int]$uptime.TotalDays, $uptime.Hours, $uptime.Minutes)
        Os          = $os.Caption
        Build       = $os.BuildNumber
        Machine     = $env:COMPUTERNAME
    }
}

function Get-CpuInfo {
    try {
        $cpu = Get-CimInstance Win32_Processor -ErrorAction Stop | Select-Object -First 1
        if (-not $cpu) { return $null }
        return [pscustomobject]@{
            Name     = ([string]$cpu.Name).Trim()
            Cores    = [int]$cpu.NumberOfCores
            Logical  = [int]$cpu.NumberOfLogicalProcessors
            MaxClock = [int]$cpu.MaxClockSpeed
        }
    } catch { return $null }
}

function Get-BatteryInfo {
    try {
        $bat = Get-CimInstance Win32_Battery -ErrorAction Stop | Select-Object -First 1
        if (-not $bat) { return $null }
        $status = 'inconnu'
        switch ([int]$bat.BatteryStatus) {
            1 { $status = 'en décharge' }
            2 { $status = 'en charge' }
            3 { $status = 'pleine' }
            4 { $status = 'faible' }
            6 { $status = 'en charge' }
            7 { $status = 'en charge (faible)' }
            8 { $status = 'en charge' }
            9 { $status = 'en charge' }
            default { $status = "code $($bat.BatteryStatus)" }
        }
        return [pscustomobject]@{
            Charge = [int]$bat.EstimatedChargeRemaining
            Status = $status
        }
    } catch { return $null }
}

function Get-PageFileUsage {
    try {
        $pf = Get-CimInstance Win32_PageFileUsage -ErrorAction Stop
        if ($pf) {
            $used = ($pf | Measure-Object CurrentUsage -Sum).Sum
            $alloc = ($pf | Measure-Object AllocatedBaseSize -Sum).Sum
            if ($null -eq $used) { $used = 0 }
            if ($null -eq $alloc) { $alloc = 0 }
            return [pscustomobject]@{
                UsedMb      = [math]::Round($used, 0)
                AllocatedMb = [math]::Round($alloc, 0)
            }
        }
    } catch { }
    return [pscustomobject]@{ UsedMb = 0; AllocatedMb = 0 }
}

function Get-CpuTemperature {
    try {
        $temps = Get-CimInstance -Namespace 'root/wmi' -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop
        $values = @()
        foreach ($t in $temps) {
            if ($t.CurrentTemperature -gt 0) {
                $celsius = [math]::Round(($t.CurrentTemperature / 10.0) - 273.15, 0)
                if ($celsius -gt 0 -and $celsius -lt 130) { $values += $celsius }
            }
        }
        if ($values.Count -gt 0) { return ($values | Measure-Object -Maximum).Maximum }
    } catch { }
    try {
        $open = Get-CimInstance -Namespace 'root/OpenHardwareMonitor' -ClassName Sensor -ErrorAction Stop |
            Where-Object { $_.SensorType -eq 'Temperature' -and $_.Name -like '*CPU*' }
        if ($open) { return [math]::Round((($open | Measure-Object Value -Maximum).Maximum), 0) }
    } catch { }
    return $null
}

function Get-GpuTemperature {
    try {
        $sensors = Get-CimInstance -Namespace 'root/OpenHardwareMonitor' -ClassName Sensor -ErrorAction Stop |
            Where-Object { $_.SensorType -eq 'Temperature' -and ($_.Name -like '*GPU*' -or $_.Name -like '*显卡*') }
        if ($sensors) { return [math]::Round((($sensors | Measure-Object Value -Maximum).Maximum), 0) }
    } catch { }
    try {
        $nv = & nvidia-smi --query-gpu=temperature.gpu --format=csv,noheader 2>$null
        if ($LASTEXITCODE -eq 0 -and $nv) {
            $first = @($nv)[0]
            if ($first -match '^\d+$') { return [int]$first }
        }
    } catch { }
    return $null
}

function Get-GpuInfo {
    try {
        $gpus = Get-CimInstance Win32_VideoController -ErrorAction Stop
        $parts = @()
        foreach ($g in $gpus) {
            if ($g.Name) { $parts += [string]$g.Name }
        }
        if ($parts.Count -gt 0) { return ($parts -join ', ') }
        return $null
    } catch { return $null }
}

function Get-ServicePressure {
    $running = @(Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Running' })
    $auto = 0
    try {
        $auto = @($running | Where-Object { $_.StartType -eq 'Automatic' }).Count
    } catch { $auto = 0 }
    return [pscustomobject]@{
        Total     = $running.Count
        Automatic = $auto
    }
}

function Get-NetworkThroughput {
    $empty = [pscustomobject]@{ RxMbps = $null; TxMbps = $null }
    try {
        $first = @(Get-NetAdapterStatistics -ErrorAction Stop)
        if ($first.Count -eq 0) { return $empty }
        $rx1 = ($first | Measure-Object ReceivedBytes -Sum).Sum
        $tx1 = ($first | Measure-Object SentBytes -Sum).Sum
        Start-Sleep -Milliseconds 1000
        $second = @(Get-NetAdapterStatistics -ErrorAction Stop)
        $rx2 = ($second | Measure-Object ReceivedBytes -Sum).Sum
        $tx2 = ($second | Measure-Object SentBytes -Sum).Sum
        if ($null -eq $rx1 -or $null -eq $rx2) { return $empty }
        $rx = [math]::Round(((($rx2 - $rx1) * 8) / 1MB), 2)
        $tx = [math]::Round(((($tx2 - $tx1) * 8) / 1MB), 2)
        if ($rx -lt 0) { $rx = 0 }
        if ($tx -lt 0) { $tx = 0 }
        return [pscustomobject]@{ RxMbps = $rx; TxMbps = $tx }
    } catch {
        return $empty
    }
}

function Get-WifiInfo {
    try {
        $out = & netsh wlan show interfaces 2>$null
        if (-not $out) { return $null }
        $text = ($out | Out-String)
        if ($text -notmatch 'SSID') { return $null }
        $ssid = ([regex]::Match($text, '(?m)^\s*SSID\s*:\s*(.+)$').Groups[1].Value)
        $signal = ([regex]::Match($text, '(?m)^\s*Signal\s*:\s*(\d+)%').Groups[1].Value)
        $radio = ([regex]::Match($text, '(?m)^\s*(?:Type de radio|Radio type)\s*:\s*(.+)$').Groups[1].Value)
        return [pscustomobject]@{
            Ssid   = $ssid.Trim()
            Signal = $signal
            Radio  = $radio.Trim()
        }
    } catch { return $null }
}
# ---------------------------------------------------------------------------
#  Réseau : IP publique, cartes, DNS, IPv6, connectivité, ports
# ---------------------------------------------------------------------------
function Get-PublicNetworkInfo {
    $info = [pscustomobject]@{ Ip = $null; Provider = $null; Country = $null; Error = $null }
    $endpoints = @(
        'https://api.ipify.org?format=json',
        'https://ipv4.icanhazip.com',
        'https://checkip.amazonaws.com'
    )
    foreach ($ep in $endpoints) {
        try {
            $raw = Invoke-RestMethod -Uri $ep -TimeoutSec 8 -UseBasicParsing -ErrorAction Stop
            $candidate = $null
            if ($raw -is [string]) {
                $candidate = $raw.Trim()
            } elseif ($raw -and $raw.PSObject.Properties.Name -contains 'ip') {
                $candidate = [string]$raw.ip
            }
            if ($candidate -and $candidate -match '^\d{1,3}(\.\d{1,3}){3}$') {
                $info.Ip = $candidate
                break
            }
        } catch {
            $info.Error = $_.Exception.Message
        }
    }
    if (-not $info.Ip) { return $info }
    try {
        $geo = Invoke-RestMethod -Uri ('https://ipapi.co/{0}/json/' -f $info.Ip) -TimeoutSec 8 -UseBasicParsing -ErrorAction Stop
        if ($geo -and -not $geo.error) {
            if ($geo.org) { $info.Provider = [string]$geo.org }
            elseif ($geo.isp) { $info.Provider = [string]$geo.isp }
            if ($geo.country_name) { $info.Country = [string]$geo.country_name }
        }
    } catch { }
    # Repli : ipapi.co est parfois bloque, ipinfo.io complete les champs manquants.
    if (-not $info.Provider -or -not $info.Country) {
        try {
            $alt = Invoke-RestMethod -Uri ('https://ipinfo.io/{0}/json' -f $info.Ip) -TimeoutSec 8 -UseBasicParsing -ErrorAction Stop
            if ($alt) {
                if (-not $info.Provider -and $alt.org) { $info.Provider = [string]$alt.org }
                if (-not $info.Country -and $alt.country) { $info.Country = [string]$alt.country }
            }
        } catch { }
    }
    return $info
}

function Get-NetworkInterfaces {
    $result = @()
    foreach ($adapter in (Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' })) {
        $address4 = ''
        try {
            $v4 = Get-NetIPAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($v4) { $address4 = [string]$v4.IPAddress }
        } catch { }
        $result += [pscustomobject]@{
            Interface = $adapter.Name
            Mac       = $adapter.MacAddress
            Address   = $address4
        }
    }
    return $result
}

function Get-DnsConfiguration {
    $result = @()
    foreach ($entry in (Get-DnsClientServerAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue)) {
        if ($entry.ServerAddresses -and @($entry.ServerAddresses).Count -gt 0) {
            $result += [pscustomobject]@{
                Interface = $entry.InterfaceAlias
                Servers   = (@($entry.ServerAddresses) -join ', ')
            }
        }
    }
    return $result
}

function Get-ExternalResolver {
    $result = [pscustomobject]@{ Ip = $null; Geo = $null; Error = $null }
    try {
        $response = Invoke-RestMethod -Uri 'https://edns.ip-api.com/json' -TimeoutSec 8 -UseBasicParsing -ErrorAction Stop
        if ($response -and $response.dns) {
            $result.Ip = [string]$response.dns.ip
            $g = $response.dns.geo
            if ($g) {
                if ($g -is [string]) {
                    $result.Geo = $g
                } else {
                    $parts = @()
                    if ($g.country) { $parts += [string]$g.country }
                    if ($g.city) { $parts += [string]$g.city }
                    if ($g.isp) { $parts += [string]$g.isp }
                    $result.Geo = ($parts -join ', ')
                }
            }
        }
    } catch {
        $result.Error = $_.Exception.Message
    }
    return $result
}

function Get-IPv6State {
    $count = 0
    foreach ($adapter in (Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { -not $_.Virtual })) {
        try {
            $addresses = @(Get-NetIPAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv6 -ErrorAction SilentlyContinue |
                Where-Object { $_.IPAddress -notlike 'fe80*' -and $_.IPAddress -ne '::1' })
            $count += $addresses.Count
        } catch { }
    }
    if ($count -gt 0) { return "actif ($count adresse(s)) sur une carte physique" }
    return 'inactif'
}

function Get-IPv6BindingState {
    $result = @()
    foreach ($adapter in (Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and -not $_.Virtual })) {
        $enabled = $false
        try {
            $binding = Get-NetAdapterBinding -Name $adapter.Name -ComponentID ms_tcpip6 -ErrorAction SilentlyContinue
            if ($binding -and $binding.Enabled) { $enabled = $true }
        } catch { }
        $result += [pscustomobject]@{ Interface = $adapter.Name; Enabled = $enabled }
    }
    return $result
}

function Set-DnsServers {
    param([string[]]$Servers)
    $changed = 0
    foreach ($adapter in (Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' })) {
        try {
            if ($Servers -and @($Servers).Count -gt 0) {
                Set-DnsClientServerAddress -InterfaceIndex $adapter.ifIndex -ServerAddresses $Servers -ErrorAction Stop
            } else {
                Set-DnsClientServerAddress -InterfaceIndex $adapter.ifIndex -ResetServerAddresses -ErrorAction Stop
            }
            $changed++
        } catch {
            Write-ToolLog "DNS non modifié sur $($adapter.Name) : $($_.Exception.Message)"
        }
    }
    return $changed
}

function Get-IPv6StateFile {
    return (Join-Path $PSScriptRoot 'ipv6-etat.json')
}

function Set-IPv6Binding {
    param([switch]$Disable)
    $stateFile = Get-IPv6StateFile

    if ($Disable) {
        $cut = @()
        foreach ($adapter in (Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and -not $_.Virtual })) {
            try {
                $binding = Get-NetAdapterBinding -Name $adapter.Name -ComponentID ms_tcpip6 -ErrorAction SilentlyContinue
                if ($binding -and $binding.Enabled) {
                    Disable-NetAdapterBinding -Name $adapter.Name -ComponentID ms_tcpip6 -ErrorAction Stop
                    $cut += $adapter.Name
                }
            } catch {
                Write-ToolLog "IPv6 non désactivé sur $($adapter.Name) : $($_.Exception.Message)"
            }
        }
        if ($cut.Count -gt 0) {
            Set-Content -LiteralPath $stateFile -Value ($cut -join "`n") -Encoding UTF8
        }
        return $cut.Count
    }

    $targets = @()
    if (Test-Path -LiteralPath $stateFile) {
        $targets = @(Get-Content -LiteralPath $stateFile | Where-Object { $_.Trim() -ne '' })
    }
    $restored = 0
    foreach ($name in $targets) {
        try {
            Enable-NetAdapterBinding -Name $name -ComponentID ms_tcpip6 -ErrorAction Stop
            $restored++
        } catch {
            Write-ToolLog "IPv6 non réactivé sur $name : $($_.Exception.Message)"
        }
    }
    if (Test-Path -LiteralPath $stateFile) {
        Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
    }
    return $restored
}

function Enable-DnsOverHttps {
    param([string]$Provider)
    $entries = @()
    if ($Provider -eq 'cloudflare') {
        $entries = @(
            @{ Address = '1.1.1.1'; Template = 'https://cloudflare-dns.com/dns-query' },
            @{ Address = '1.0.0.1'; Template = 'https://cloudflare-dns.com/dns-query' }
        )
    } elseif ($Provider -eq 'quad9') {
        $entries = @(
            @{ Address = '9.9.9.9'; Template = 'https://dns.quad9.net/dns-query' },
            @{ Address = '149.112.112.112'; Template = 'https://dns.quad9.net/dns-query' }
        )
    }
    $done = 0
    foreach ($entry in $entries) {
        try {
            $existing = Get-DnsClientDohServerAddress -ServerAddress $entry.Address -ErrorAction SilentlyContinue
            if ($existing) {
                Set-DnsClientDohServerAddress -ServerAddress $entry.Address -DohTemplate $entry.Template -AllowFallbackToUdp $false -AutoUpgrade $true -ErrorAction Stop
            } else {
                Add-DnsClientDohServerAddress -ServerAddress $entry.Address -DohTemplate $entry.Template -AllowFallbackToUdp $false -AutoUpgrade $true -ErrorAction Stop
            }
            $done++
        } catch {
            Write-ToolLog "DoH non appliqué pour $($entry.Address) : $($_.Exception.Message)"
        }
    }
    return $done
}

function Invoke-ConnectivityTest {
    $result = [pscustomobject]@{ Internet = $false; Dns = $false; LatencyMs = $null; Error = $null }
    $ping = $null
    try {
        $ping = New-Object System.Net.NetworkInformation.Ping
        $reply = $ping.Send('1.1.1.1', 2000)
        if ($reply -and $reply.Status -eq [System.Net.NetworkInformation.IPStatus]::Success) {
            $result.Internet = $true
            $result.LatencyMs = $reply.RoundtripTime
        }
    } catch {
        $result.Error = $_.Exception.Message
    } finally {
        if ($ping) { $ping.Dispose() }
    }
    try {
        $null = [System.Net.Dns]::GetHostAddresses('www.microsoft.com')
        $result.Dns = $true
    } catch {
        $result.Dns = $false
    }
    return $result
}

function Get-ListeningPorts {
    param([int]$Count = 30)
    $names = @{}
    foreach ($p in (Get-Process -ErrorAction SilentlyContinue)) { $names[[int]$p.Id] = $p.ProcessName }
    $result = @()
    foreach ($conn in (Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Sort-Object LocalPort | Select-Object -First $Count)) {
        $owner = [int]$conn.OwningProcess
        $name = ''
        if ($names.ContainsKey($owner)) { $name = $names[$owner] }
        $result += [pscustomobject]@{
            Port     = $conn.LocalPort
            Address  = $conn.LocalAddress
            Process  = $name
            Pid      = $owner
        }
    }
    return $result
}

# ---------------------------------------------------------------------------
#  Proxy
# ---------------------------------------------------------------------------
function Get-ProxyState {
    $enabled = $false
    $server = ''
    try {
        $props = Get-ItemProperty -Path $script:proxyKey -ErrorAction Stop
        if ($props -and $props.ProxyEnable -eq 1) { $enabled = $true }
        if ($props -and $props.PSObject.Properties.Name -contains 'ProxyServer') { $server = [string]$props.ProxyServer }
    } catch { }
    return [pscustomobject]@{ Enabled = $enabled; Server = $server }
}

function Set-ProxyState {
    param(
        [switch]$Enabled,
        [string]$Server
    )
    if ($Enabled) {
        Set-ItemProperty -Path $script:proxyKey -Name ProxyEnable -Value 1
        if (-not (Get-ItemProperty -Path $script:proxyKey -Name ProxyServer -ErrorAction SilentlyContinue)) {
            New-ItemProperty -Path $script:proxyKey -Name ProxyServer -Value $Server -PropertyType String -Force | Out-Null
        } else {
            Set-ItemProperty -Path $script:proxyKey -Name ProxyServer -Value $Server
        }
        Set-ItemProperty -Path $script:proxyKey -Name ProxyOverride -Value '<local>'
    } else {
        Set-ItemProperty -Path $script:proxyKey -Name ProxyEnable -Value 0
        Set-ItemProperty -Path $script:proxyKey -Name ProxyServer -Value ''
    }
    try { [MemTool]::RefreshProxySettings() } catch { }
    return (Get-ProxyState)
}

# ---------------------------------------------------------------------------
#  Confidentialité
# ---------------------------------------------------------------------------
function Test-PrivacyLeaks {
    $net = Get-PublicNetworkInfo
    $resolver = Get-ExternalResolver
    $proxy = Get-ProxyState
    $ipv6 = Get-IPv6State
    $passed = 0
    $issues = @()

    if ($proxy.Enabled) { $passed++ }
    else { $issues += 'Aucun proxy actif : votre IP réelle est visible des sites.' }

    if ($ipv6 -eq 'inactif') { $passed++ }
    else { $issues += 'IPv6 actif : il contourne un proxy ou VPN IPv4.' }

    $publicResolvers = @('1.1.1.1', '1.0.0.1', '9.9.9.9', '149.112.112.112')
    $isPublic = $false
    if ($resolver.Ip -and ($publicResolvers -contains $resolver.Ip)) { $isPublic = $true }
    if ($resolver.Geo -and ($resolver.Geo -match 'Cloudflare|Quad9|Google|Cisco')) { $isPublic = $true }
    if ($isPublic) { $passed++ }
    elseif ($resolver.Ip) { $issues += "Résolveur DNS $($resolver.Ip) ($($resolver.Geo)) : vos requêtes sortent chez ce fournisseur." }
    else { $issues += 'Résolveur DNS indéterminé.' }

    return [pscustomobject]@{
        Passed   = $passed
        Total    = 3
        Issues   = $issues
        Ip       = $net.Ip
        Resolver = $resolver.Ip
    }
}

# ---------------------------------------------------------------------------
#  Entretien
# ---------------------------------------------------------------------------
function Clear-TempFiles {
    $cutoff = (Get-Date).AddHours(-1)
    $removed = 0
    $freed = 0
    $paths = @($env:TEMP, (Join-Path $env:WINDIR 'Temp'))
    foreach ($root in $paths) {
        if (-not $root -or -not (Test-Path -LiteralPath $root)) { continue }
        foreach ($file in (Get-ChildItem -LiteralPath $root -Recurse -Force -File -ErrorAction SilentlyContinue)) {
            if ($file.LastWriteTime -lt $cutoff) {
                try {
                    $size = $file.Length
                    Remove-Item -LiteralPath $file.FullName -Force -ErrorAction Stop
                    $removed++
                    $freed += $size
                } catch { }
            }
        }
    }
    return [pscustomobject]@{ Files = $removed; FreedMb = [math]::Round($freed / 1MB, 1) }
}

function Clear-Recycle {
    $freeBefore = 0
    $freeAfter = 0
    try {
        $d = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'" -ErrorAction SilentlyContinue
        if ($d) { $freeBefore = [double]$d.FreeSpace }
    } catch { }
    $ok = $false
    try {
        Clear-RecycleBin -DriveLetter C -Force -ErrorAction Stop
        $ok = $true
    } catch {
        try {
            Clear-RecycleBin -Force -ErrorAction Stop
            $ok = $true
        } catch {
            $ok = $false
        }
    }
    try {
        $d2 = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'" -ErrorAction SilentlyContinue
        if ($d2) { $freeAfter = [double]$d2.FreeSpace }
    } catch { }
    $freed = 0
    if ($freeAfter -gt $freeBefore) { $freed = [math]::Round(($freeAfter - $freeBefore) / 1MB, 0) }
    return [pscustomobject]@{ Ok = $ok; FreedMb = $freed }
}

# ---------------------------------------------------------------------------
#  Programmes au démarrage
# ---------------------------------------------------------------------------
$script:disabledPrefix = '__DISABLED__'

function Get-StartupPrograms {
    $entries = New-Object System.Collections.Generic.List[object]
    $runKeys = @(
        @{ Path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; Location = 'HKCU' },
        @{ Path = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'; Location = 'HKLM' },
        @{ Path = 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; Location = 'HKLM (32)' }
    )
    $disabledPrefix = $script:disabledPrefix
    foreach ($key in $runKeys) {
        try {
            $props = Get-ItemProperty -Path $key.Path -ErrorAction Stop
            foreach ($p in $props.PSObject.Properties) {
                if ($p.Name -notlike 'PS*') {
                    $isDisabled = $false
                    $displayName = $p.Name
                    if ($p.Name.StartsWith($disabledPrefix)) {
                        $isDisabled = $true
                        $displayName = $p.Name.Substring($disabledPrefix.Length)
                    }
                    $entries.Add([pscustomobject]@{
                        Name     = $displayName
                        Location = $key.Location
                        Command  = [string]$p.Value
                        Type     = 'regkey'
                        RegPath  = $key.Path
                        RegName  = $p.Name
                        Enabled  = (-not $isDisabled)
                        RawName  = $p.Name
                    })
                }
            }
        } catch { }
    }
    $folders = @(
        @{ Path = [Environment]::GetFolderPath('Startup'); Location = 'Démarrage (utilisateur)' },
        @{ Path = [Environment]::GetFolderPath('CommonStartup'); Location = 'Démarrage (tous)' }
    )
    foreach ($f in $folders) {
        try {
            if ($f.Path -and (Test-Path -LiteralPath $f.Path)) {
                foreach ($lnk in (Get-ChildItem -LiteralPath $f.Path -Filter *.lnk -ErrorAction SilentlyContinue)) {
                    $entries.Add([pscustomobject]@{
                        Name     = $lnk.BaseName
                        Location = $f.Location
                        Command  = $lnk.Name
                        Type     = 'folder'
                        FullPath = $lnk.FullName
                        Enabled  = $true
                        RawName  = $lnk.Name
                    })
                }
            }
        } catch { }
    }
    return $entries
}

# ---------------------------------------------------------------------------
#  Rapports texte
# ---------------------------------------------------------------------------
function Export-MemoryReport {
    param([string]$Path)
    $snap = Get-MemorySnapshot
    $lines = New-Object System.Collections.Generic.List[string]
    $lines.Add("Rapport mémoire — $(Get-Date -Format 'dd/MM/yyyy HH:mm:ss')")
    $lines.Add("Machine : $env:COMPUTERNAME")
    $lines.Add('')
    $lines.Add("Total     : $($snap.TotalMb) Mo")
    $lines.Add("Utilisée  : $($snap.UsedMb) Mo ($($snap.Percent) %)")
    $lines.Add("Libre     : $($snap.FreeMb) Mo")
    $lines.Add("Engagée   : $($snap.CommitMb) Mo")
    $lines.Add('')
    $lines.Add('Processus les plus gourmands :')
    foreach ($proc in (Get-TopProcesses -Count 25)) {
        $lines.Add(('{0,-32} {1,7} {2,10:N0} Mo' -f $proc.Name, $proc.Id, $proc.Memory))
    }
    $sys = Get-SystemSnapshot
    $lines.Add('')
    $lines.Add("Système   : $($sys.Os) build $($sys.Build) · CPU $($sys.Cpu) % · Disque $($sys.DiskFreeGb)/$($sys.DiskTotalGb) Go")
    $net = Get-PublicNetworkInfo
    if ($net.Ip) { $lines.Add("IP publique : $($net.Ip) · $($net.Provider) ($($net.Country))") }
    $lines.Add('')
    $lines.Add('Généré par Outil Mémoire, Réseau & Système.')
    Set-Content -LiteralPath $Path -Value $lines -Encoding UTF8
    return $Path
}
# ---------------------------------------------------------------------------
#  Speedtest : mesure réelle, avec progression
# ---------------------------------------------------------------------------
$script:speedHistoryFile = Join-Path $env:APPDATA 'OutilMemoireReseau\speed-history.json'
$script:speedHistory = New-Object System.Collections.ArrayList

function Load-SpeedHistory {
    try {
        if (Test-Path -LiteralPath $script:speedHistoryFile) {
            $raw = Get-Content -LiteralPath $script:speedHistoryFile -Raw -Encoding UTF8
            if ($raw) {
                $data = $raw | ConvertFrom-Json
                foreach ($item in @($data)) {
                    if ($item) { [void]$script:speedHistory.Add($item) }
                }
            }
        }
    } catch {
        Write-ToolLog "Historique illisible : $($_.Exception.Message)"
    }
}

function Save-SpeedHistory {
    try {
        $dir = Split-Path -Parent $script:speedHistoryFile
        if (-not (Test-Path -LiteralPath $dir)) {
            New-Item -ItemType Directory -Path $dir -Force | Out-Null
        }
        $json = '[]'
        if ($script:speedHistory.Count -gt 0) {
            $json = $script:speedHistory | ConvertTo-Json -Depth 4
        }
        [System.IO.File]::WriteAllText($script:speedHistoryFile, $json, (New-Object System.Text.UTF8Encoding($false)))
    } catch {
        Write-ToolLog "Historique non enregistré : $($_.Exception.Message)"
    }
}

function Get-SpeedEndpoints {
    param([string]$Server)
    $endpoints = @{
        'Cloudflare' = [pscustomobject]@{
            Label       = 'Cloudflare'
            LatencyUrl  = 'https://speed.cloudflare.com/__down?bytes=1000'
            DownloadUrl = 'https://speed.cloudflare.com/__down?bytes={0}'
            UploadUrl   = 'https://speed.cloudflare.com/__up'
        }
        'Fast.com' = [pscustomobject]@{
            Label       = 'Fast.com (mesure Cloudflare)'
            LatencyUrl  = 'https://fast.com/'
            DownloadUrl = 'https://speed.cloudflare.com/__down?bytes={0}'
            UploadUrl   = 'https://speed.cloudflare.com/__up'
        }
        'Google' = [pscustomobject]@{
            Label       = 'Google (mesure Cloudflare)'
            LatencyUrl  = 'https://www.gstatic.com/generate_204'
            DownloadUrl = 'https://speed.cloudflare.com/__down?bytes={0}'
            UploadUrl   = 'https://speed.cloudflare.com/__up'
        }
    }
    if (-not $endpoints.ContainsKey($Server)) { $Server = 'Cloudflare' }
    return $endpoints[$Server]
}

function Get-SpeedProfile {
    param([string]$Mode)
    switch ($Mode) {
        'Quick' { return [pscustomobject]@{ DownloadBytes = 10000000; UploadBytes = 5000000 } }
        'Full' { return [pscustomobject]@{ DownloadBytes = 100000000; UploadBytes = 20000000 } }
        default { return [pscustomobject]@{ DownloadBytes = 25000000; UploadBytes = 10000000 } }
    }
}

function Measure-SpeedDownload {
    param(
        [string]$Url,
        [int]$ExpectedBytes,
        [int]$TimeoutMs = 45000,
        [scriptblock]$Progress = $null
    )
    $req = [System.Net.WebRequest]::Create($Url)
    $req.Timeout = $TimeoutMs
    $req.ReadWriteTimeout = $TimeoutMs
    $req.UserAgent = 'OutilMemoireReseau/2.0'
    $resp = $req.GetResponse()
    $stream = $resp.GetResponseStream()
    $buffer = New-Object byte[] 131072
    $total = 0
    $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    $lastReport = -1
    try {
        while ($true) {
            $read = $stream.Read($buffer, 0, $buffer.Length)
            if ($read -le 0) { break }
            $total += $read
            if ($Progress) {
                $elapsedMs = $stopwatch.ElapsedMilliseconds
                if ($lastReport -lt 0 -or ($elapsedMs - $lastReport) -ge 200) {
                    $lastReport = $elapsedMs
                    & $Progress $total $ExpectedBytes
                }
            }
            if ($stopwatch.ElapsedMilliseconds -gt $TimeoutMs) { break }
        }
    } finally {
        try { $stream.Close() } catch { }
        try { $resp.Close() } catch { }
        $stopwatch.Stop()
    }
    $seconds = $stopwatch.Elapsed.TotalSeconds
    $mbps = 0
    if ($seconds -gt 0 -and $total -gt 0) {
        $mbps = [math]::Round((($total * 8) / 1MB) / $seconds, 2)
    }
    return [pscustomobject]@{ Bytes = $total; Seconds = $seconds; Mbps = $mbps }
}

function Measure-SpeedUpload {
    param(
        [string]$Url,
        [int]$SizeBytes = 10485760,
        [int]$TimeoutMs = 60000,
        [scriptblock]$Progress = $null
    )
    $data = New-Object byte[] $SizeBytes
    $rand = New-Object System.Random
    $rand.NextBytes($data)

    $req = [System.Net.WebRequest]::Create($Url)
    $req.Method = 'POST'
    $req.ContentType = 'application/octet-stream'
    $req.ContentLength = $data.Length
    $req.Timeout = $TimeoutMs
    $req.ReadWriteTimeout = $TimeoutMs
    $req.UserAgent = 'OutilMemoireReseau/2.0'

    $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    $stream = $req.GetRequestStream()
    $chunk = 131072
    try {
        $sent = 0
        while ($sent -lt $data.Length) {
            $len = [math]::Min($chunk, $data.Length - $sent)
            $stream.Write($data, $sent, $len)
            $sent += $len
            if ($Progress) { & $Progress ([int](($sent * 100) / $data.Length)) }
        }
    } finally {
        try { $stream.Close() } catch { }
    }
    $resp = $req.GetResponse()
    try { $resp.Close() } catch { }
    $stopwatch.Stop()

    $seconds = $stopwatch.Elapsed.TotalSeconds
    $mbps = 0
    if ($seconds -gt 0) {
        $mbps = [math]::Round((($data.Length * 8) / 1MB) / $seconds, 2)
    }
    return [pscustomobject]@{ Bytes = $data.Length; Seconds = $seconds; Mbps = $mbps }
}

function Invoke-SpeedTest {
    param(
        [string]$Server = 'Cloudflare',
        [string]$TestMode = 'Standard',
        [scriptblock]$Progress = $null
    )

    $result = [pscustomobject]@{
        DownloadMbps = 0
        UploadMbps   = 0
        LatencyMs    = $null
        Server       = $Server
        Endpoint     = ''
        Error        = $null
        TestMode     = $TestMode
        Timestamp    = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
    }

    $ep = Get-SpeedEndpoints -Server $Server
    $profile = Get-SpeedProfile -Mode $TestMode
    $result.Endpoint = $ep.Label

    $notify = $Progress
    if ($notify) { & $notify ([pscustomobject]@{ Phase = 'Latency'; Percent = 5 }) }

    try {
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        $req = [System.Net.WebRequest]::Create($ep.LatencyUrl)
        $req.Method = 'HEAD'
        $req.Timeout = 10000
        $req.UserAgent = 'OutilMemoireReseau/2.0'
        $resp = $req.GetResponse()
        $resp.Close()
        $sw.Stop()
        $result.LatencyMs = [math]::Round($sw.Elapsed.TotalMilliseconds, 0)
    } catch {
        $result.LatencyMs = $null
    }

    $downloadUrl = ($ep.DownloadUrl -f $profile.DownloadBytes)
    $downloadProgress = $null
    if ($notify) {
        $downloadProgress = ({
            param($received, $expected)
            $pct = 12
            if ($expected -gt 0) { $pct = 10 + [int](($received * 78) / $expected) }
            if ($pct -gt 88) { $pct = 88 }
            & $notify ([pscustomobject]@{ Phase = 'Download'; Percent = $pct; Bytes = $received })
        }).GetNewClosure()
    }
    try {
        $dl = Measure-SpeedDownload -Url $downloadUrl -ExpectedBytes $profile.DownloadBytes -Progress $downloadProgress
        $result.DownloadMbps = $dl.Mbps
        if ($dl.Bytes -eq 0) {
            $result.Error = 'Téléchargement : aucune donnée reçue.'
        }
    } catch {
        $result.Error = "Téléchargement : $($_.Exception.Message)"
    }

    $uploadProgress = $null
    if ($notify) {
        $uploadProgress = ({
            param($pct)
            $mapped = 88 + [int]($pct * 0.12)
            if ($mapped -gt 100) { $mapped = 100 }
            & $notify ([pscustomobject]@{ Phase = 'Upload'; Percent = $mapped })
        }).GetNewClosure()
    }
    try {
        $up = Measure-SpeedUpload -Url $ep.UploadUrl -SizeBytes $profile.UploadBytes -Progress $uploadProgress
        $result.UploadMbps = $up.Mbps
    } catch {
        if (-not $result.Error) {
            $result.Error = "Envoi : $($_.Exception.Message)"
        }
    }

    if ($notify) { & $notify ([pscustomobject]@{ Phase = 'Done'; Percent = 100 }) }
    return $result
}

# ---------------------------------------------------------------------------
#  Réglages persistants (mêmes chemins que la version d'origine)
# ---------------------------------------------------------------------------
$script:configPath = Join-Path $env:LOCALAPPDATA 'OutilMemoireReseau\config.json'

function Get-AppConfig {
    $cfg = @{ Interval = 1; Threshold = 85 }
    try {
        if (Test-Path -LiteralPath $script:configPath) {
            $json = Get-Content -LiteralPath $script:configPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($null -ne $json.Interval -and [int]$json.Interval -ge 0 -and [int]$json.Interval -le 2) {
                $cfg.Interval = [int]$json.Interval
            }
            if ($null -ne $json.Threshold -and [int]$json.Threshold -ge 50 -and [int]$json.Threshold -le 99) {
                $cfg.Threshold = [int]$json.Threshold
            }
        }
    } catch { }
    return $cfg
}

function Save-AppConfig {
    param([int]$Interval, [int]$Threshold)
    try {
        $dir = Split-Path -Parent $script:configPath
        if (-not (Test-Path -LiteralPath $dir)) {
            New-Item -ItemType Directory -Path $dir -Force | Out-Null
        }
        $payload = @{ Interval = $Interval; Threshold = $Threshold } | ConvertTo-Json
        [System.IO.File]::WriteAllText($script:configPath, $payload, (New-Object System.Text.UTF8Encoding($false)))
    } catch {
        Write-ToolLog "Configuration non enregistrée : $($_.Exception.Message)"
    }
}

# ---------------------------------------------------------------------------
#  Notification Windows (sans dépendance)
# ---------------------------------------------------------------------------
function Show-Toast {
    param([string]$Title, [string]$Body, [string]$Icon = 'Info')
    try {
        $iconMap = @{ Info = 64; Warn = 48; Error = 16 }
        $iconCode = 64
        if ($iconMap.ContainsKey($Icon)) { $iconCode = $iconMap[$Icon] }
        $safeTitle = $Title -replace '"', "'"
        $safeBody = $Body -replace '"', "'"
        $vbs = "Set shell = CreateObject(""WScript.Shell"")" + "`r`n" +
               "shell.Popup """ + $safeBody + """, 5, """ + $safeTitle + """, " + $iconCode + "`r`n" +
               "Set fso = CreateObject(""Scripting.FileSystemObject"")" + "`r`n" +
               "On Error Resume Next" + "`r`n" +
               "fso.DeleteFile WScript.ScriptFullName, True" + "`r`n"
        $tmpVbs = Join-Path $env:TEMP 'outil-toast.vbs'
        Set-Content -LiteralPath $tmpVbs -Value $vbs -Encoding ASCII
        Start-Process -FilePath 'wscript.exe' -ArgumentList ('"' + $tmpVbs + '"') -WindowStyle Hidden
    } catch {
        Write-ToolLog "Notification impossible : $($_.Exception.Message)"
    }
}

# ---------------------------------------------------------------------------
#  Export PDF autonome (sans bibliothèque externe)
# ---------------------------------------------------------------------------
function ConvertTo-PdfText {
    param([string]$Text)
    if (-not $Text) { return '' }
    $s = $Text
    $s = $s -replace '→', '->'
    $s = $s -replace '↓', 'v'
    $s = $s -replace '↑', '^'
    $s = $s -replace '—', '-'
    $s = $s -replace '–', '-'
    $s = $s.Replace([string][char]0x2019, "'")
    $s = $s.Replace([string][char]0x2018, "'")
    $s = $s.Replace([string][char]0x201C, '"')
    $s = $s.Replace([string][char]0x201D, '"')
    $s = $s -replace 'œ', 'oe'
    $s = $s -replace '€', 'EUR'
    $sb = New-Object System.Text.StringBuilder
    foreach ($ch in $s.ToCharArray()) {
        $code = [int]$ch
        if ($code -eq 92) { [void]$sb.Append('\\') }
        elseif ($code -eq 40) { [void]$sb.Append('\(') }
        elseif ($code -eq 41) { [void]$sb.Append('\)') }
        elseif ($code -eq 10 -or $code -eq 13) { [void]$sb.Append(' ') }
        elseif ($code -lt 32) { [void]$sb.Append(' ') }
        elseif ($code -gt 255) { [void]$sb.Append('?') }
        else { [void]$sb.Append($ch) }
    }
    return $sb.ToString()
}

function Export-DiagnosticPdf {
    param(
        [string]$Path,
        [string[]]$Lines
    )
    $enc = [System.Text.Encoding]::GetEncoding(1252)
    $linesPerPage = 50
    $pages = New-Object System.Collections.Generic.List[object]

    if (-not $Lines -or $Lines.Count -eq 0) { $Lines = @('Diagnostic vide') }
    for ($i = 0; $i -lt $Lines.Count; $i += $linesPerPage) {
        $last = [math]::Min($i + $linesPerPage - 1, $Lines.Count - 1)
        $chunk = @()
        for ($j = $i; $j -le $last; $j++) { $chunk += [string]$Lines[$j] }
        $pages.Add($chunk)
    }
    if ($pages.Count -eq 0) { $pages.Add(@('Diagnostic vide')) }

    $pageNumbers = @()
    $nextNumber = 4
    foreach ($p in $pages) {
        $pageNumbers += $nextNumber
        $nextNumber += 2
    }

    $objects = New-Object System.Collections.Generic.List[string]
    $kids = @()
    foreach ($n in $pageNumbers) { $kids += "$n 0 R" }
    $objects.Add("1 0 obj`n<< /Type /Catalog /Pages 2 0 R >>`nendobj`n")
    $objects.Add("2 0 obj`n<< /Type /Pages /Kids [$($kids -join ' ')] /Count $($pages.Count) >>`nendobj`n")
    $objects.Add("3 0 obj`n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`nendobj`n")

    for ($index = 0; $index -lt $pages.Count; $index++) {
        $pageNumber = $pageNumbers[$index]
        $contentNumber = $pageNumber + 1
        $sb = New-Object System.Text.StringBuilder
        [void]$sb.Append("BT`n/F1 9 Tf`n14 TL`n40 790 Td`n")
        $firstLine = $true
        foreach ($line in $pages[$index]) {
            $literal = '(' + (ConvertTo-PdfText -Text $line) + ') Tj'
            if ($firstLine) {
                [void]$sb.Append("$literal`n")
                $firstLine = $false
            } else {
                [void]$sb.Append("T* $literal`n")
            }
        }
        [void]$sb.Append('ET')
        $content = $sb.ToString()
        $objects.Add("$pageNumber 0 obj`n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents $contentNumber 0 R >>`nendobj`n")
        $objects.Add("$contentNumber 0 obj`n<< /Length $($enc.GetByteCount($content)) >>`nstream`n$content`nendstream`nendobj`n")
    }

    $pdf = "%PDF-1.4`n"
    $offsets = @()
    foreach ($obj in $objects) {
        $offsets += $enc.GetByteCount($pdf)
        $pdf += $obj
    }
    $xrefPosition = $enc.GetByteCount($pdf)
    $totalObjects = $objects.Count + 1
    $xref = "xref`n0 $totalObjects`n0000000000 65535 f `n"
    foreach ($offset in $offsets) { $xref += ('{0:D10} 00000 n ' -f $offset) + "`n" }
    $xref += "trailer`n<< /Size $totalObjects /Root 1 0 R >>`nstartxref`n$xrefPosition`n%%EOF`n"
    $pdf += $xref

    [System.IO.File]::WriteAllBytes($Path, $enc.GetBytes($pdf))
}
# ---------------------------------------------------------------------------
#  Modes sans interface
# ---------------------------------------------------------------------------
if ($SelfTest) {
    '--- MEMOIRE ---'
    $snap = Get-MemorySnapshot
    "Total    : $($snap.TotalMb) Mo"
    "Utilisee : $($snap.UsedMb) Mo ($($snap.Percent) %)"
    "Libre    : $($snap.FreeMb) Mo"
    "Engagee  : $($snap.CommitMb) Mo"
    '--- SYSTEME ---'
    $sys = Get-SystemSnapshot
    "CPU      : $($sys.Cpu) %"
    "Disque C : $($sys.DiskFreeGb) / $($sys.DiskTotalGb) Go libres"
    "Uptime   : $($sys.Uptime)"
    "OS       : $($sys.Os) build $($sys.Build)"
    '--- RESEAU ---'
    $net = Get-PublicNetworkInfo
    if ($net.Ip) { "IP publique : $($net.Ip) / $($net.Provider) / $($net.Country)" }
    else { "IP publique : echec ($($net.Error))" }
    $conn = Invoke-ConnectivityTest
    "Ping 1.1.1.1 : $($conn.Internet) (latence $($conn.LatencyMs) ms)"
    "Resolution DNS : $($conn.Dns)"
    '--- CARTES RESEAU (MAC) ---'
    Get-NetworkInterfaces | Format-Table -AutoSize | Out-String | Write-Output
    '--- CONFIDENTIALITE ---'
    $resolver = Get-ExternalResolver
    if ($resolver.Ip) { "Resolveur DNS vu de l'exterieur : $($resolver.Ip) ($($resolver.Geo))" }
    else { "Resolveur DNS : indetermine ($($resolver.Error))" }
    $servers = Get-DnsConfiguration
    if (@($servers).Count -gt 0) { $servers | Format-Table -AutoSize | Out-String | Write-Output }
    else { 'DNS configures : automatique' }
    "IPv6 : $(Get-IPv6State)"
    foreach ($b in (Get-IPv6BindingState)) { "Liaison IPv6 sur $($b.Interface) : $($b.Enabled)" }
    '--- TEST DE FUITE ---'
    $leak = Test-PrivacyLeaks
    "Controles reussis : $($leak.Passed)/$($leak.Total)"
    foreach ($issue in $leak.Issues) { "  - $issue" }
    '--- PORTS EN ECOUTE (5 premiers) ---'
    Get-ListeningPorts -Count 5 | Format-Table -AutoSize | Out-String | Write-Output
    '--- PROXY ---'
    $proxy = Get-ProxyState
    "Actif : $($proxy.Enabled) ; serveur : [$($proxy.Server)]"
    '--- ADMIN ---'
    "Administrateur : $(Test-IsAdmin)"
    exit 0
}

if ($PurgeStandby) {
    $ok = $false
    try { $ok = [MemTool]::PurgeStandbyList() } catch { $ok = $false }
    if ($ok) {
        [void][System.Windows.Forms.MessageBox]::Show('La liste de veille a ete purgee.', 'Outil Memoire', 'OK', 'Information')
    } else {
        [void][System.Windows.Forms.MessageBox]::Show('La purge a echoue (droits insuffisants).', 'Outil Memoire', 'OK', 'Warning')
    }
    exit 0
}

if ($SetDns) {
    $changed = 0
    $dohCount = 0
    if ($SetDns -eq 'cloudflare') {
        $changed = Set-DnsServers -Servers @('1.1.1.1', '1.0.0.1')
        $dohCount = Enable-DnsOverHttps -Provider 'cloudflare'
    } elseif ($SetDns -eq 'quad9') {
        $changed = Set-DnsServers -Servers @('9.9.9.9', '149.112.112.112')
        $dohCount = Enable-DnsOverHttps -Provider 'quad9'
    } else {
        $changed = Set-DnsServers
    }
    $message = "Configuration DNS appliquee sur $changed interface(s)."
    if ($dohCount -gt 0) { $message += " Chiffrement DoH actif sur $dohCount serveur(s)." }
    if ($changed -eq 0) { $message = "Aucune interface modifiee : droits insuffisants ou reseau inactif." }
    [void][System.Windows.Forms.MessageBox]::Show($message, 'Outil DNS', 'OK', 'Information')
    exit 0
}

if ($SetIPv6) {
    $changed = 0
    if ($SetIPv6 -eq 'off') { $changed = Set-IPv6Binding -Disable }
    else { $changed = Set-IPv6Binding }
    $message = "IPv6 modifie sur $changed carte(s)."
    if ($changed -eq 0) { $message = "Aucune carte modifiee : droits insuffisants ou carte inactive." }
    [void][System.Windows.Forms.MessageBox]::Show($message, 'Outil IPv6', 'OK', 'Information')
    exit 0
}

if ($PrivateMode) {
    $dnsChanged = Set-DnsServers -Servers @('1.1.1.1', '1.0.0.1')
    $dohCount = Enable-DnsOverHttps -Provider 'cloudflare'
    $cut = Set-IPv6Binding -Disable
    try { $null = & ipconfig /flushdns 2>$null } catch { }

    $lines = @()
    $lines += "DNS Cloudflare : $dnsChanged interface(s)"
    $lines += "Chiffrement DoH : $dohCount serveur(s)"
    $lines += "IPv6 coupe : $cut carte(s)"
    $lines += 'Cache DNS vide'
    $lines += ''
    $lines += 'Le proxy se regle dans la fenetre principale.'
    [void][System.Windows.Forms.MessageBox]::Show(($lines -join [Environment]::NewLine), 'Mode prive', 'OK', 'Information')
    exit 0
}
# ---------------------------------------------------------------------------
#  Interface
# ---------------------------------------------------------------------------
$colBg     = [System.Drawing.Color]::FromArgb(11, 18, 32)
$colPanel  = [System.Drawing.Color]::FromArgb(20, 30, 51)
$colText   = [System.Drawing.Color]::FromArgb(230, 237, 247)
$colMuted  = [System.Drawing.Color]::FromArgb(150, 156, 166)
$colAccent = [System.Drawing.Color]::FromArgb(59, 130, 246)
$colWarn   = [System.Drawing.Color]::FromArgb(255, 138, 61)
$colOk     = [System.Drawing.Color]::FromArgb(78, 201, 120)

$fontTitle  = New-Object System.Drawing.Font('Segoe UI Semibold', 14)
$fontNormal = New-Object System.Drawing.Font('Segoe UI', 9)
$fontSmall  = New-Object System.Drawing.Font('Segoe UI', 8)
$fontHuge   = New-Object System.Drawing.Font('Segoe UI Semibold', 22)
$fontMono   = New-Object System.Drawing.Font('Consolas', 11)

function New-Label {
    param(
        [string]$Text,
        [int]$X,
        [int]$Y,
        [System.Drawing.Font]$Font,
        [System.Drawing.Color]$Color,
        [int]$Width = 0
    )
    $label = New-Object System.Windows.Forms.Label
    $label.Text = $Text
    $label.Location = New-Object System.Drawing.Point($X, $Y)
    $label.Font = $Font
    $label.ForeColor = $Color
    if ($Width -gt 0) {
        $label.AutoSize = $false
        $label.Size = New-Object System.Drawing.Size($Width, 20)
    } else {
        $label.AutoSize = $true
    }
    return $label
}

function New-Button {
    param(
        [string]$Text,
        [int]$X,
        [int]$Y,
        [int]$Width = 170,
        [System.Drawing.Color]$Back = [System.Drawing.Color]::Empty
    )
    $button = New-Object System.Windows.Forms.Button
    $button.Text = $Text
    $button.Location = New-Object System.Drawing.Point($X, $Y)
    $button.Size = New-Object System.Drawing.Size($Width, 32)
    $button.FlatStyle = 'Flat'
    $button.FlatAppearance.BorderSize = 0
    if ($Back -ne [System.Drawing.Color]::Empty) {
        $button.BackColor = $Back
        $button.ForeColor = [System.Drawing.Color]::White
    } else {
        $button.BackColor = $colPanel
        $button.ForeColor = $colText
    }
    $button.Font = $fontNormal
    $button.Cursor = 'Hand'
    return $button
}

function New-ListView {
    $list = New-Object System.Windows.Forms.ListView
    $list.View = 'Details'
    $list.FullRowSelect = $true
    $list.GridLines = $false
    $list.BorderStyle = 'None'
    $list.BackColor = $colPanel
    $list.ForeColor = $colText
    $list.Font = $fontNormal
    $list.Dock = 'Fill'
    $list.HeaderStyle = 'Nonclickable'
    return $list
}

function New-Group {
    param([string]$Text, [int]$X, [int]$Y, [int]$W, [int]$H, [string]$Anchor = 'Top,Left,Right')
    $group = New-Object System.Windows.Forms.GroupBox
    $group.Text = "  $Text  "
    $group.Location = New-Object System.Drawing.Point($X, $Y)
    $group.Size = New-Object System.Drawing.Size($W, $H)
    $group.Anchor = $Anchor
    $group.ForeColor = $colMuted
    $group.BackColor = $colBg
    return $group
}

function New-Combo {
    param([int]$X, [int]$Y, [int]$W, [string[]]$Items, [int]$Selected = 0)
    $combo = New-Object System.Windows.Forms.ComboBox
    $combo.Location = New-Object System.Drawing.Point($X, $Y)
    $combo.Size = New-Object System.Drawing.Size($W, 24)
    $combo.DropDownStyle = 'DropDownList'
    $combo.FlatStyle = 'Flat'
    $combo.BackColor = $colPanel
    $combo.ForeColor = $colText
    foreach ($item in $Items) { [void]$combo.Items.Add($item) }
    if ($combo.Items.Count -gt $Selected) { $combo.SelectedIndex = $Selected }
    return $combo
}

function New-TextBox {
    param([int]$X, [int]$Y, [int]$W, [string]$Text = '')
    $box = New-Object System.Windows.Forms.TextBox
    $box.Location = New-Object System.Drawing.Point($X, $Y)
    $box.Size = New-Object System.Drawing.Size($W, 24)
    $box.Text = $Text
    $box.BackColor = $colPanel
    $box.ForeColor = $colText
    $box.BorderStyle = 'FixedSingle'
    return $box
}

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Outil Mémoire, Réseau & Système'
$form.Size = New-Object System.Drawing.Size(960, 720)
$form.MinimumSize = New-Object System.Drawing.Size(880, 640)
$form.StartPosition = 'CenterScreen'
$form.BackColor = $colBg
$form.ForeColor = $colText
$form.Font = $fontNormal

$header = New-Label -Text 'Outil Mémoire, Réseau & Système' -X 24 -Y 12 -Font $fontTitle -Color $colText
$subtitle = New-Label -Text 'Surveillance, libération de mémoire · adresse IP, proxy, connectivité · entretien Windows' -X 26 -Y 44 -Font $fontSmall -Color $colMuted
$form.Controls.Add($header)
$form.Controls.Add($subtitle)

$btnTabMem   = New-Button -Text 'Mémoire' -X 24 -Y 72 -Width 130 -Back $colAccent
$btnTabNet   = New-Button -Text 'Réseau & IP' -X 162 -Y 72 -Width 130
$btnTabSpeed = New-Button -Text 'Speedtest' -X 300 -Y 72 -Width 130
$btnTabSys   = New-Button -Text 'Système' -X 438 -Y 72 -Width 130
$btnTabPriv  = New-Button -Text 'Confidentialité' -X 576 -Y 72 -Width 150
$btnTabDiag  = New-Button -Text 'Diagnostic' -X 734 -Y 72 -Width 130
$form.Controls.Add($btnTabMem)
$form.Controls.Add($btnTabNet)
$form.Controls.Add($btnTabSpeed)
$form.Controls.Add($btnTabSys)
$form.Controls.Add($btnTabPriv)
$form.Controls.Add($btnTabDiag)

$panelMem   = New-Object System.Windows.Forms.Panel
$panelNet   = New-Object System.Windows.Forms.Panel
$panelSpeed = New-Object System.Windows.Forms.Panel
$panelSys   = New-Object System.Windows.Forms.Panel
$panelPriv  = New-Object System.Windows.Forms.Panel
$panelDiag  = New-Object System.Windows.Forms.Panel
foreach ($panel in @($panelMem, $panelNet, $panelSpeed, $panelSys, $panelPriv, $panelDiag)) {
    $panel.Location = New-Object System.Drawing.Point(12, 114)
    $panel.Size = New-Object System.Drawing.Size(920, 540)
    $panel.Anchor = 'Top,Left,Right,Bottom'
    $panel.BackColor = $colBg
    $form.Controls.Add($panel)
}
$panelNet.Visible = $false
$panelSpeed.Visible = $false
$panelSys.Visible = $false
$panelPriv.Visible = $false
$panelDiag.Visible = $false

# ------------------------------- Onglet Mémoire
$lblPercent = New-Label -Text '-- %' -X 12 -Y 0 -Font $fontHuge -Color $colAccent
$lblMemoryLine = New-Label -Text 'Lecture en cours...' -X 16 -Y 46 -Font $fontNormal -Color $colMuted
$panelMem.Controls.Add($lblPercent)
$panelMem.Controls.Add($lblMemoryLine)

$barTrack = New-Object System.Windows.Forms.Panel
$barTrack.Location = New-Object System.Drawing.Point(14, 76)
$barTrack.Size = New-Object System.Drawing.Size(880, 14)
$barTrack.BackColor = $colPanel
$barTrack.Anchor = 'Top,Left,Right'
$panelMem.Controls.Add($barTrack)

$barFill = New-Object System.Windows.Forms.Panel
$barFill.Location = New-Object System.Drawing.Point(0, 0)
$barFill.Size = New-Object System.Drawing.Size(0, 14)
$barFill.BackColor = $colAccent
$barTrack.Controls.Add($barFill)

$lblUsed   = New-Label -Text 'Utilisée : --' -X 16 -Y 100 -Font $fontNormal -Color $colText
$lblFree   = New-Label -Text 'Libre : --' -X 230 -Y 100 -Font $fontNormal -Color $colText
$lblTotal  = New-Label -Text 'Total : --' -X 420 -Y 100 -Font $fontNormal -Color $colText
$lblCommit = New-Label -Text 'Engagée : --' -X 620 -Y 100 -Font $fontNormal -Color $colText
$panelMem.Controls.Add($lblUsed)
$panelMem.Controls.Add($lblFree)
$panelMem.Controls.Add($lblTotal)
$panelMem.Controls.Add($lblCommit)

$grpProc = New-Group -Text 'Processus par mémoire utilisée' -X 14 -Y 134 -W 880 -H 240
$panelMem.Controls.Add($grpProc)

$lstProc = New-ListView
[void]$lstProc.Columns.Add('Processus', 380)
[void]$lstProc.Columns.Add('PID', 100)
[void]$lstProc.Columns.Add('Mémoire', 140)
[void]$lstProc.Columns.Add('Part', 100)
$grpProc.Controls.Add($lstProc)

$lblFilter = New-Label -Text 'Filtrer' -X 16 -Y 386 -Font $fontSmall -Color $colMuted
$txtFilter = New-TextBox -X 16 -Y 404 -W 200
$panelMem.Controls.Add($lblFilter)
$panelMem.Controls.Add($txtFilter)

$lblInterval = New-Label -Text 'Rafraîchissement' -X 236 -Y 386 -Font $fontSmall -Color $colMuted
$cmbInterval = New-Combo -X 236 -Y 404 -W 90 -Items @('1 s', '2 s', '5 s') -Selected 1
$panelMem.Controls.Add($lblInterval)
$panelMem.Controls.Add($cmbInterval)

$chkAuto = New-Object System.Windows.Forms.CheckBox
$chkAuto.Text = 'Libérer automatiquement au-delà de'
$chkAuto.Location = New-Object System.Drawing.Point(346, 404)
$chkAuto.Size = New-Object System.Drawing.Size(250, 24)
$chkAuto.ForeColor = $colText
$chkAuto.FlatStyle = 'Flat'
$panelMem.Controls.Add($chkAuto)

$numThreshold = New-Object System.Windows.Forms.NumericUpDown
$numThreshold.Location = New-Object System.Drawing.Point(602, 404)
$numThreshold.Size = New-Object System.Drawing.Size(60, 24)
$numThreshold.Minimum = 50
$numThreshold.Maximum = 99
$numThreshold.Value = 85
$numThreshold.BackColor = $colPanel
$numThreshold.ForeColor = $colText
$numThreshold.BorderStyle = 'FixedSingle'
$panelMem.Controls.Add($numThreshold)

$lblPercentSign = New-Label -Text '%' -X 666 -Y 406 -Font $fontNormal -Color $colMuted
$panelMem.Controls.Add($lblPercentSign)

$btnRefreshMem = New-Button -Text 'Rafraîchir' -X 16 -Y 442 -Width 140
$btnTrimMem    = New-Button -Text 'Libérer la mémoire' -X 166 -Y 442 -Width 210 -Back $colAccent
$btnPurgeMem   = New-Button -Text 'Purger le cache (admin)' -X 386 -Y 442 -Width 210
$btnExportMem  = New-Button -Text 'Exporter un rapport' -X 606 -Y 442 -Width 180
$panelMem.Controls.Add($btnRefreshMem)
$panelMem.Controls.Add($btnTrimMem)
$panelMem.Controls.Add($btnPurgeMem)
$panelMem.Controls.Add($btnExportMem)

$lblMemStatus = New-Label -Text 'Prêt.' -X 18 -Y 484 -Font $fontSmall -Color $colMuted -Width 870
$panelMem.Controls.Add($lblMemStatus)
# ------------------------------- Onglet Réseau
$lblIpCaption = New-Label -Text 'IP publique actuelle' -X 16 -Y 0 -Font $fontSmall -Color $colMuted
$lblPublicIp = New-Label -Text '—' -X 16 -Y 20 -Font $fontMono -Color $colAccent
$lblPublicDetail = New-Label -Text '' -X 18 -Y 52 -Font $fontSmall -Color $colMuted
$btnRefreshIp = New-Button -Text "Actualiser l'IP" -X 712 -Y 18 -Width 180
$panelNet.Controls.Add($lblIpCaption)
$panelNet.Controls.Add($lblPublicIp)
$panelNet.Controls.Add($lblPublicDetail)
$panelNet.Controls.Add($btnRefreshIp)

$grpProxy = New-Group -Text 'Passer par un proxy (masquer son IP publique)' -X 14 -Y 82 -W 880 -H 146
$panelNet.Controls.Add($grpProxy)

$lblType = New-Label -Text 'Type' -X 18 -Y 30 -Font $fontSmall -Color $colMuted
$cmbType = New-Combo -X 18 -Y 50 -W 120 -Items @('HTTP', 'SOCKS5') -Selected 0
$grpProxy.Controls.Add($lblType)
$grpProxy.Controls.Add($cmbType)

$lblHostLabel = New-Label -Text 'Hôte' -X 154 -Y 30 -Font $fontSmall -Color $colMuted
$txtHost = New-TextBox -X 154 -Y 50 -W 250 -Text '127.0.0.1'
$grpProxy.Controls.Add($lblHostLabel)
$grpProxy.Controls.Add($txtHost)

$lblPortLabel = New-Label -Text 'Port' -X 420 -Y 30 -Font $fontSmall -Color $colMuted
$txtPort = New-TextBox -X 420 -Y 50 -W 80 -Text '9050'
$grpProxy.Controls.Add($lblPortLabel)
$grpProxy.Controls.Add($txtPort)

$btnProxyOn  = New-Button -Text 'Activer le proxy' -X 520 -Y 46 -Width 160 -Back $colOk
$btnProxyOff = New-Button -Text 'Revenir en direct' -X 690 -Y 46 -Width 170
$grpProxy.Controls.Add($btnProxyOn)
$grpProxy.Controls.Add($btnProxyOff)

$lblProxyState = New-Label -Text 'Proxy : —' -X 18 -Y 92 -Font $fontNormal -Color $colText -Width 840
$grpProxy.Controls.Add($lblProxyState)

$lblProxyNote = New-Label -Text "L'outil configure Windows pour utiliser le proxy que vous fournissez : il n'en crée pas et ne garantit pas l'anonymat." -X 18 -Y 120 -Font $fontSmall -Color $colWarn -Width 840
$grpProxy.Controls.Add($lblProxyNote)

$grpIfaces = New-Group -Text 'Cartes réseau et adresses MAC' -X 14 -Y 236 -W 430 -H 208
$panelNet.Controls.Add($grpIfaces)

$lstIfaces = New-ListView
[void]$lstIfaces.Columns.Add('Interface', 140)
[void]$lstIfaces.Columns.Add('IPv4', 110)
[void]$lstIfaces.Columns.Add('MAC', 140)
$grpIfaces.Controls.Add($lstIfaces)

$grpPorts = New-Group -Text 'Ports en écoute (30 premiers)' -X 454 -Y 236 -W 440 -H 208
$panelNet.Controls.Add($grpPorts)

$lstPorts = New-ListView
[void]$lstPorts.Columns.Add('Port', 70)
[void]$lstPorts.Columns.Add('Processus', 190)
[void]$lstPorts.Columns.Add('PID', 70)
$grpPorts.Controls.Add($lstPorts)

$btnTestConn = New-Button -Text 'Tester la connexion' -X 16 -Y 456 -Width 190 -Back $colAccent
$btnFlushDns = New-Button -Text 'Vider le cache DNS' -X 216 -Y 456 -Width 180
$btnCopyIp   = New-Button -Text "Copier l'IP" -X 406 -Y 456 -Width 150
$panelNet.Controls.Add($btnTestConn)
$panelNet.Controls.Add($btnFlushDns)
$panelNet.Controls.Add($btnCopyIp)

$lblNetStatus = New-Label -Text '' -X 18 -Y 498 -Font $fontSmall -Color $colMuted -Width 870
$panelNet.Controls.Add($lblNetStatus)

# ------------------------------- Onglet Speedtest
$lblSpeedCaption = New-Label -Text 'Test de débit Internet' -X 16 -Y 0 -Font $fontSmall -Color $colMuted
$panelSpeed.Controls.Add($lblSpeedCaption)

$grpSpeedConfig = New-Group -Text 'Configuration' -X 14 -Y 30 -W 880 -H 80
$panelSpeed.Controls.Add($grpSpeedConfig)

$lblSpeedServer = New-Label -Text 'Serveur' -X 18 -Y 20 -Font $fontSmall -Color $colMuted
$cmbSpeedServer = New-Combo -X 18 -Y 40 -W 150 -Items @('Cloudflare', 'Fast.com', 'Google') -Selected 0
$grpSpeedConfig.Controls.Add($lblSpeedServer)
$grpSpeedConfig.Controls.Add($cmbSpeedServer)

$lblSpeedMode = New-Label -Text 'Mode' -X 180 -Y 20 -Font $fontSmall -Color $colMuted
$cmbSpeedMode = New-Combo -X 180 -Y 40 -W 120 -Items @('Rapide (~10s)', 'Standard (~20s)', 'Complet (~40s)') -Selected 1
$grpSpeedConfig.Controls.Add($lblSpeedMode)
$grpSpeedConfig.Controls.Add($cmbSpeedMode)

$chkSpeedAutoSave = New-Object System.Windows.Forms.CheckBox
$chkSpeedAutoSave.Text = 'Sauvegarder automatiquement'
$chkSpeedAutoSave.Location = New-Object System.Drawing.Point(320, 40)
$chkSpeedAutoSave.Size = New-Object System.Drawing.Size(200, 24)
$chkSpeedAutoSave.ForeColor = $colText
$chkSpeedAutoSave.FlatStyle = 'Flat'
$chkSpeedAutoSave.Checked = $true
$grpSpeedConfig.Controls.Add($chkSpeedAutoSave)

$grpSpeedResults = New-Group -Text 'Résultats' -X 14 -Y 120 -W 880 -H 140
$panelSpeed.Controls.Add($grpSpeedResults)

$lblSpeedDownload = New-Label -Text 'Téléchargement : -- Mb/s' -X 18 -Y 30 -Font $fontTitle -Color $colOk
$grpSpeedResults.Controls.Add($lblSpeedDownload)

$lblSpeedUpload = New-Label -Text 'Envoi : -- Mb/s' -X 18 -Y 70 -Font $fontTitle -Color $colAccent
$grpSpeedResults.Controls.Add($lblSpeedUpload)

$lblSpeedLatency = New-Label -Text 'Latence : -- ms' -X 18 -Y 110 -Font $fontNormal -Color $colText
$grpSpeedResults.Controls.Add($lblSpeedLatency)

$lblSpeedServerUsed = New-Label -Text 'Serveur : --' -X 300 -Y 110 -Font $fontNormal -Color $colMuted
$grpSpeedResults.Controls.Add($lblSpeedServerUsed)

$btnRunSpeedTest     = New-Button -Text 'Lancer le Speedtest' -X 18 -Y 275 -Width 220 -Back $colAccent
$btnSpeedSave        = New-Button -Text 'Enregistrer (TXT)' -X 250 -Y 275 -Width 160
$btnSpeedExportJson  = New-Button -Text 'Exporter JSON' -X 420 -Y 275 -Width 140
$btnSpeedExportCsv   = New-Button -Text 'Exporter CSV' -X 570 -Y 275 -Width 140
$btnSpeedClearHistory = New-Button -Text "Effacer l'historique" -X 720 -Y 275 -Width 160 -Back $colWarn
$panelSpeed.Controls.Add($btnRunSpeedTest)
$panelSpeed.Controls.Add($btnSpeedSave)
$panelSpeed.Controls.Add($btnSpeedExportJson)
$panelSpeed.Controls.Add($btnSpeedExportCsv)
$panelSpeed.Controls.Add($btnSpeedClearHistory)

$grpSpeedProgress = New-Group -Text 'Progression' -X 14 -Y 315 -W 880 -H 70
$panelSpeed.Controls.Add($grpSpeedProgress)

$lblSpeedProgressText = New-Label -Text 'En attente...' -X 18 -Y 20 -Font $fontNormal -Color $colText
$grpSpeedProgress.Controls.Add($lblSpeedProgressText)

$barSpeedProgress = New-Object System.Windows.Forms.ProgressBar
$barSpeedProgress.Location = New-Object System.Drawing.Point(18, 44)
$barSpeedProgress.Size = New-Object System.Drawing.Size(850, 20)
$barSpeedProgress.Style = 'Continuous'
$grpSpeedProgress.Controls.Add($barSpeedProgress)

$grpSpeedHistory = New-Group -Text 'Historique des tests' -X 14 -Y 392 -W 880 -H 118
$panelSpeed.Controls.Add($grpSpeedHistory)

$lstSpeedHistory = New-ListView
[void]$lstSpeedHistory.Columns.Add('Date/Heure', 140)
[void]$lstSpeedHistory.Columns.Add('Téléchargement (Mb/s)', 160)
[void]$lstSpeedHistory.Columns.Add('Envoi (Mb/s)', 140)
[void]$lstSpeedHistory.Columns.Add('Latence (ms)', 100)
[void]$lstSpeedHistory.Columns.Add('Serveur', 130)
[void]$lstSpeedHistory.Columns.Add('Mode', 80)
$lstSpeedHistory.Dock = 'None'
$lstSpeedHistory.Location = New-Object System.Drawing.Point(14, 30)
$lstSpeedHistory.Size = New-Object System.Drawing.Size(850, 80)
$grpSpeedHistory.Controls.Add($lstSpeedHistory)

$lblSpeedStatus = New-Label -Text "Prêt. Choisissez un serveur et un mode, puis cliquez sur 'Lancer le Speedtest'." -X 18 -Y 514 -Font $fontSmall -Color $colMuted -Width 870
$panelSpeed.Controls.Add($lblSpeedStatus)
# ------------------------------- Onglet Système
$lblSysCpu    = New-Label -Text 'Processeur : --' -X 18 -Y 10 -Font $fontNormal -Color $colText
$lblSysDisk   = New-Label -Text 'Disque C: : --' -X 18 -Y 40 -Font $fontNormal -Color $colText
$lblSysUptime = New-Label -Text 'Démarrage : --' -X 18 -Y 70 -Font $fontNormal -Color $colText
$lblSysOs     = New-Label -Text 'Système : --' -X 18 -Y 100 -Font $fontNormal -Color $colText
$panelSys.Controls.Add($lblSysCpu)
$panelSys.Controls.Add($lblSysDisk)
$panelSys.Controls.Add($lblSysUptime)
$panelSys.Controls.Add($lblSysOs)

$grpMaint = New-Group -Text 'Entretien' -X 14 -Y 140 -W 880 -H 150
$panelSys.Controls.Add($grpMaint)

$btnEmptyTrash = New-Button -Text 'Vider la corbeille' -X 18 -Y 40 -Width 200
$btnCleanTemp  = New-Button -Text 'Nettoyer les fichiers temporaires' -X 228 -Y 40 -Width 280 -Back $colAccent
$btnFlushDns2  = New-Button -Text 'Vider le cache DNS' -X 518 -Y 40 -Width 200
$grpMaint.Controls.Add($btnEmptyTrash)
$grpMaint.Controls.Add($btnCleanTemp)
$grpMaint.Controls.Add($btnFlushDns2)

$lblSysStatus = New-Label -Text 'Prêt.' -X 18 -Y 96 -Font $fontSmall -Color $colMuted -Width 840
$grpMaint.Controls.Add($lblSysStatus)

$lblSysHint = New-Label -Text "La libération de mémoire est un confort : Windows gère déjà la RAM. Ces actions vident des caches, elles ne réparent rien." -X 18 -Y 310 -Font $fontSmall -Color $colMuted -Width 880
$panelSys.Controls.Add($lblSysHint)

$grpStartup = New-Group -Text 'Programmes au démarrage' -X 14 -Y 340 -W 880 -H 190
$panelSys.Controls.Add($grpStartup)

$lstStartup = New-ListView
[void]$lstStartup.Columns.Add('Nom', 200)
[void]$lstStartup.Columns.Add('État', 70)
[void]$lstStartup.Columns.Add('Emplacement', 150)
[void]$lstStartup.Columns.Add('Commande', 430)
$lstStartup.Dock = 'None'
$lstStartup.Location = New-Object System.Drawing.Point(14, 30)
$lstStartup.Size = New-Object System.Drawing.Size(850, 110)
$grpStartup.Controls.Add($lstStartup)

$btnDisableStartup = New-Button -Text 'Désactiver la sélection' -X 14 -Y 148 -Width 170 -Back $colWarn
$btnEnableStartup  = New-Button -Text 'Réactiver la sélection' -X 194 -Y 148 -Width 170 -Back $colOk
$btnDelStartup     = New-Button -Text 'Supprimer la sélection' -X 374 -Y 148 -Width 180
$grpStartup.Controls.Add($btnDisableStartup)
$grpStartup.Controls.Add($btnEnableStartup)
$grpStartup.Controls.Add($btnDelStartup)

$lblStartupStatus = New-Label -Text 'Sélectionnez un élément, puis cliquez sur Désactiver, Réactiver ou Supprimer.' -X 564 -Y 156 -Width 300 -Font $fontSmall -Color $colMuted
$grpStartup.Controls.Add($lblStartupStatus)

# ------------------------------- Onglet Confidentialité
$lblPrivCaption = New-Label -Text 'Ce que votre connexion révèle' -X 18 -Y 0 -Font $fontNormal -Color $colText
$panelPriv.Controls.Add($lblPrivCaption)

$lblPrivIp = New-Label -Text 'IP publique : --' -X 18 -Y 28 -Font $fontNormal -Color $colAccent
$panelPriv.Controls.Add($lblPrivIp)

$lblPrivResolver = New-Label -Text "Résolveur DNS vu de l'extérieur : --" -X 18 -Y 56 -Font $fontNormal -Color $colText
$panelPriv.Controls.Add($lblPrivResolver)

$lblPrivDns = New-Label -Text 'DNS configurés : --' -X 18 -Y 84 -Font $fontSmall -Color $colMuted -Width 870
$lblPrivDns.Size = New-Object System.Drawing.Size(870, 40)
$panelPriv.Controls.Add($lblPrivDns)

$lblPrivV6 = New-Label -Text 'IPv6 : --' -X 18 -Y 130 -Font $fontNormal -Color $colText
$panelPriv.Controls.Add($lblPrivV6)

$lblPrivProxy = New-Label -Text 'Proxy : --' -X 18 -Y 158 -Font $fontNormal -Color $colText
$panelPriv.Controls.Add($lblPrivProxy)

$btnPrivRefresh = New-Button -Text 'Relancer le diagnostic' -X 646 -Y 20 -Width 234 -Back $colAccent
$panelPriv.Controls.Add($btnPrivRefresh)

$grpDns = New-Group -Text 'Changer de serveurs DNS' -X 14 -Y 196 -W 880 -H 112
$panelPriv.Controls.Add($grpDns)

$btnDnsCloudflare = New-Button -Text 'Cloudflare 1.1.1.1' -X 18 -Y 30 -Width 210 -Back $colOk
$btnDnsQuad9      = New-Button -Text 'Quad9 9.9.9.9' -X 238 -Y 30 -Width 190
$btnDnsAuto       = New-Button -Text 'Automatique (fournisseur)' -X 438 -Y 30 -Width 220
$grpDns.Controls.Add($btnDnsCloudflare)
$grpDns.Controls.Add($btnDnsQuad9)
$grpDns.Controls.Add($btnDnsAuto)

$lblPrivStatus = New-Label -Text 'Prêt.' -X 18 -Y 72 -Font $fontSmall -Color $colMuted -Width 840
$grpDns.Controls.Add($lblPrivStatus)

$grpV6 = New-Group -Text 'IPv6 (fuite derrière un proxy ou VPN IPv4)' -X 14 -Y 316 -W 880 -H 104
$panelPriv.Controls.Add($grpV6)

$lblV6State = New-Label -Text 'Liaison ms_tcpip6 : --' -X 18 -Y 24 -Font $fontNormal -Color $colText
$grpV6.Controls.Add($lblV6State)

$btnV6Off = New-Button -Text 'Désactiver IPv6' -X 18 -Y 50 -Width 210 -Back $colOk
$btnV6On  = New-Button -Text 'Réactiver IPv6' -X 238 -Y 50 -Width 210
$grpV6.Controls.Add($btnV6Off)
$grpV6.Controls.Add($btnV6On)

$lblV6Status = New-Label -Text '' -X 462 -Y 56 -Font $fontSmall -Color $colMuted -Width 390
$grpV6.Controls.Add($lblV6Status)

$btnPrivateMode = New-Button -Text 'Mode privé renforcé' -X 18 -Y 428 -Width 250 -Back $colAccent
$btnLeakTest    = New-Button -Text 'Tester les fuites' -X 278 -Y 428 -Width 190
$panelPriv.Controls.Add($btnPrivateMode)
$panelPriv.Controls.Add($btnLeakTest)

$lblVerdict = New-Label -Text 'Aucun test lancé.' -X 18 -Y 466 -Font $fontNormal -Color $colMuted -Width 880
$lblVerdict.Size = New-Object System.Drawing.Size(880, 36)
$panelPriv.Controls.Add($lblVerdict)

$limitsText = "Outil local : il réduit l'exposition (DNS chiffré, IPv6, proxy) mais ne rend pas anonyme. Un VPN de confiance ou Tor Browser reste indispensable, sans compte connecté."
$lblPrivLimits = New-Label -Text $limitsText -X 18 -Y 508 -Font $fontSmall -Color $colMuted -Width 880
$lblPrivLimits.Size = New-Object System.Drawing.Size(880, 28)
$panelPriv.Controls.Add($lblPrivLimits)

# ------------------------------- Onglet Diagnostic
$lblDiagCpuTemp = New-Label -Text 'Température CPU : --' -X 18 -Y 6 -Font $fontNormal -Color $colText
$lblDiagGpuTemp = New-Label -Text 'Température GPU : --' -X 320 -Y 6 -Font $fontNormal -Color $colText
$lblDiagGpu     = New-Label -Text 'GPU : --' -X 18 -Y 34 -Font $fontNormal -Color $colText -Width 860
$lblDiagPf      = New-Label -Text "Fichier d'échange : --" -X 18 -Y 62 -Font $fontNormal -Color $colText
$lblDiagSvc     = New-Label -Text 'Services Windows : --' -X 18 -Y 90 -Font $fontNormal -Color $colText
$panelDiag.Controls.Add($lblDiagCpuTemp)
$panelDiag.Controls.Add($lblDiagGpuTemp)
$panelDiag.Controls.Add($lblDiagGpu)
$panelDiag.Controls.Add($lblDiagPf)
$panelDiag.Controls.Add($lblDiagSvc)

$grpDiagNet = New-Group -Text 'Débit réseau (mesure sur 1 s)' -X 14 -Y 120 -W 430 -H 110
$panelDiag.Controls.Add($grpDiagNet)
$lblDiagRx = New-Label -Text 'Réception : --' -X 18 -Y 30 -Font $fontNormal -Color $colOk
$lblDiagTx = New-Label -Text 'Émission  : --' -X 18 -Y 58 -Font $fontNormal -Color $colAccent
$grpDiagNet.Controls.Add($lblDiagRx)
$grpDiagNet.Controls.Add($lblDiagTx)

$grpDiagWifi = New-Group -Text 'Wi-Fi' -X 454 -Y 120 -W 440 -H 110
$panelDiag.Controls.Add($grpDiagWifi)
$lblDiagWifiSsid = New-Label -Text 'SSID : --' -X 18 -Y 30 -Font $fontNormal -Color $colText
$lblDiagWifiSignal = New-Label -Text 'Signal : --' -X 18 -Y 58 -Font $fontNormal -Color $colWarn
$grpDiagWifi.Controls.Add($lblDiagWifiSsid)
$grpDiagWifi.Controls.Add($lblDiagWifiSignal)

$grpDiagChart = New-Group -Text 'Historique mémoire (60 s)' -X 14 -Y 240 -W 880 -H 200
$panelDiag.Controls.Add($grpDiagChart)

$chartPanel = New-Object System.Windows.Forms.PictureBox
$chartPanel.Location = New-Object System.Drawing.Point(10, 24)
$chartPanel.Size = New-Object System.Drawing.Size(860, 168)
$chartPanel.BackColor = $colPanel
$chartPanel.SizeMode = [System.Windows.Forms.PictureBoxSizeMode]::Normal
$grpDiagChart.Controls.Add($chartPanel)

$btnDiagAnalyze   = New-Button -Text 'Analyse complète' -X 14 -Y 450 -Width 200 -Back $colAccent
$btnDiagExport    = New-Button -Text 'Exporter le diagnostic' -X 224 -Y 450 -Width 220
$btnDiagExportPdf = New-Button -Text 'Exporter PDF' -X 454 -Y 450 -Width 160 -Back $colOk
$panelDiag.Controls.Add($btnDiagAnalyze)
$panelDiag.Controls.Add($btnDiagExport)
$panelDiag.Controls.Add($btnDiagExportPdf)

$lblDiagStatus = New-Label -Text 'Prêt.' -X 18 -Y 490 -Font $fontSmall -Color $colMuted -Width 870
$panelDiag.Controls.Add($lblDiagStatus)
# ---------------------------------------------------------------------------
#  État interne
# ---------------------------------------------------------------------------
$script:allProcesses = @()
$script:lastAutoTrim = (Get-Date).AddMinutes(-10)
$script:lastHistorySample = (Get-Date)
$script:lastMemToast = (Get-Date).AddMinutes(-10)
$script:memHistory = New-Object System.Collections.ArrayList
$script:memHistoryMax = 60
$script:chartBitmap = New-Object System.Drawing.Bitmap(860, 168)

$drawMemChart = {
    try {
        if ($script:memHistory.Count -eq 0) { return }
        $g = [System.Drawing.Graphics]::FromImage($script:chartBitmap)
        try {
            $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
            $w = $script:chartBitmap.Width
            $h = $script:chartBitmap.Height
            $g.Clear($colPanel)
            $count = $script:memHistory.Count
            if ($count -ge 2) {
                $stepX = $w / [math]::Max(1, $script:memHistoryMax - 1)
                $points = New-Object System.Collections.Generic.List[object]
                for ($i = 0; $i -lt $count; $i++) {
                    $x = $w - (($count - 1 - $i) * $stepX)
                    $y = $h - (([double]$script:memHistory[$i] / 100.0) * $h)
                    if ($y -lt 1) { $y = 1 }
                    if ($y -gt ($h - 1)) { $y = $h - 1 }
                    $points.Add((New-Object System.Drawing.PointF([single]$x, [single]$y)))
                }
                $pen = New-Object System.Drawing.Pen($colAccent, 2)
                try { $g.DrawLines($pen, $points.ToArray()) } finally { $pen.Dispose() }
            }
            $brush = New-Object System.Drawing.SolidBrush($colMuted)
            $smallFont = New-Object System.Drawing.Font('Consolas', 7)
            try {
                $g.DrawString('100%', $smallFont, $brush, 4, 2)
                $g.DrawString('0%', $smallFont, $brush, 4, ($h - 14))
            } finally {
                $smallFont.Dispose()
                $brush.Dispose()
            }
        } finally {
            $g.Dispose()
        }
        $chartPanel.Image = $script:chartBitmap
    } catch {
        Write-ToolLog "Graphique mémoire : $($_.Exception.Message)"
    }
}

$updateMemory = {
    try {
        $snap = Get-MemorySnapshot
        $lblPercent.Text = ('{0} %' -f $snap.Percent)
        $lblMemoryLine.Text = ('{0:N0} Mo utilisés sur {1:N0} Mo' -f $snap.UsedMb, $snap.TotalMb)
        $lblUsed.Text = ('Utilisée : {0:N0} Mo' -f $snap.UsedMb)
        $lblFree.Text = ('Libre : {0:N0} Mo' -f $snap.FreeMb)
        $lblTotal.Text = ('Total : {0:N1} Go' -f ($snap.TotalMb / 1024))
        $lblCommit.Text = ('Engagée : {0:N0} Mo' -f $snap.CommitMb)

        $width = [int]($barTrack.ClientSize.Width * ($snap.Percent / 100))
        if ($width -lt 0) { $width = 0 }
        $barFill.Width = $width

        if ($snap.Percent -ge 90) {
            $barFill.BackColor = $colWarn
            $lblPercent.ForeColor = $colWarn
        } elseif ($snap.Percent -ge 70) {
            $barFill.BackColor = $colAccent
            $lblPercent.ForeColor = $colAccent
        } else {
            $barFill.BackColor = $colOk
            $lblPercent.ForeColor = $colOk
        }

        if ($snap.Percent -ge 90 -and ((Get-Date) - $script:lastMemToast).TotalSeconds -ge 60) {
            $script:lastMemToast = Get-Date
            Show-Toast -Title 'Mémoire critique' -Body ('Utilisation à {0} % ({1:N0} Mo sur {2:N0} Mo)' -f $snap.Percent, $snap.UsedMb, $snap.TotalMb) -Icon Warn
        }

        if (((Get-Date) - $script:lastHistorySample).TotalSeconds -ge 1) {
            $script:lastHistorySample = Get-Date
            [void]$script:memHistory.Add([double]$snap.Percent)
            while ($script:memHistory.Count -gt $script:memHistoryMax) { $script:memHistory.RemoveAt(0) }
            if ($panelDiag.Visible) { & $drawMemChart }
        }

        if ($chkAuto.Checked -and $snap.Percent -ge [int]$numThreshold.Value -and ((Get-Date) - $script:lastAutoTrim).TotalSeconds -ge 60) {
            $script:lastAutoTrim = Get-Date
            $auto = Invoke-WorkingSetTrim
            $lblMemStatus.Text = ('Libération automatique : {0} processus, environ {1:N0} Mo.' -f $auto.Processes, $auto.FreedMb)
            $snap = Get-MemorySnapshot
        }

        $script:allProcesses = Get-TopProcesses -Count 40
        $filter = $txtFilter.Text.Trim()
        $shown = $script:allProcesses
        if ($filter.Length -gt 0) {
            $shown = @($script:allProcesses | Where-Object { $_.Name -like "*$filter*" })
        }

        $lstProc.BeginUpdate()
        try {
            $lstProc.Items.Clear()
            foreach ($proc in $shown) {
                $part = 0
                if ($snap.TotalMb -gt 0) { $part = [math]::Round(($proc.Memory / $snap.TotalMb) * 100, 1) }
                $item = New-Object System.Windows.Forms.ListViewItem($proc.Name)
                [void]$item.SubItems.Add([string]$proc.Id)
                [void]$item.SubItems.Add(('{0:N0} Mo' -f $proc.Memory))
                [void]$item.SubItems.Add(('{0:N1} %' -f $part))
                if ($proc.Memory -ge 500) { $item.ForeColor = $colWarn }
                [void]$lstProc.Items.Add($item)
            }
        } finally {
            $lstProc.EndUpdate()
        }
    } catch {
        $lblMemStatus.Text = "Erreur de lecture : $($_.Exception.Message)"
    }
}
$updateSystem = {
    try {
        $sys = Get-SystemSnapshot
        $cpuInfo = Get-CpuInfo
        if ($cpuInfo) {
            $ghz = [math]::Round($cpuInfo.MaxClock / 1000.0, 2)
            $lblSysCpu.Text = ('Processeur : {0}% · {1} · {2} cœurs · {3} GHz' -f $sys.Cpu, $cpuInfo.Name, $cpuInfo.Cores, $ghz)
        } else {
            $lblSysCpu.Text = ('Processeur : {0} %' -f $sys.Cpu)
        }
        $lblSysDisk.Text = ('Disque C: : {0:N1} Go libres sur {1:N0} Go' -f $sys.DiskFreeGb, $sys.DiskTotalGb)
        $lblSysUptime.Text = ('Allumé depuis : {0}' -f $sys.Uptime)
        $bat = Get-BatteryInfo
        if ($bat) {
            $lblSysOs.Text = ('Système : {0} build {1} · {2} · Batterie {3}% ({4})' -f $sys.Os, $sys.Build, $sys.Machine, $bat.Charge, $bat.Status)
        } else {
            $lblSysOs.Text = ('Système : {0} build {1} · {2}' -f $sys.Os, $sys.Build, $sys.Machine)
        }

        $lstStartup.BeginUpdate()
        try {
            $lstStartup.Items.Clear()
            foreach ($s in (Get-StartupPrograms)) {
                $stateText = 'Actif'
                if (-not $s.Enabled) { $stateText = 'Inactif' }
                $item = New-Object System.Windows.Forms.ListViewItem($s.Name)
                [void]$item.SubItems.Add($stateText)
                [void]$item.SubItems.Add($s.Location)
                [void]$item.SubItems.Add($s.Command)
                $item.Tag = $s
                if (-not $s.Enabled) { $item.ForeColor = [System.Drawing.Color]::Gray }
                [void]$lstStartup.Items.Add($item)
            }
        } finally {
            $lstStartup.EndUpdate()
        }
    } catch {
        $lblSysStatus.Text = "Erreur de lecture : $($_.Exception.Message)"
    }
}

$updatePrivacy = {
    $lblPrivStatus.Text = 'Diagnostic en cours...'
    $form.Refresh()
    $net = Get-PublicNetworkInfo
    if ($net.Ip) {
        $lblPrivIp.Text = "IP publique : $($net.Ip) · $($net.Provider) ($($net.Country))"
    } else {
        $lblPrivIp.Text = 'IP publique : indisponible'
    }

    $resolver = Get-ExternalResolver
    if ($resolver.Ip) {
        $lblPrivResolver.Text = "Résolveur DNS vu de l'extérieur : $($resolver.Ip) ($($resolver.Geo))"
    } else {
        $lblPrivResolver.Text = "Résolveur DNS vu de l'extérieur : indéterminé"
    }

    $servers = Get-DnsConfiguration
    $parts = @()
    foreach ($entry in $servers) { $parts += ($entry.Interface + ' -> ' + $entry.Servers) }
    if ($parts.Count -eq 0) {
        $lblPrivDns.Text = "DNS configurés : automatique (fournis par le routeur ou le fournisseur d'accès)"
    } else {
        $lblPrivDns.Text = 'DNS configurés : ' + ($parts -join '  |  ')
    }

    $activeOn = @()
    foreach ($binding in (Get-IPv6BindingState)) {
        if ($binding.Enabled) { $activeOn += $binding.Interface }
    }
    if ($activeOn.Count -gt 0) {
        $lblPrivV6.Text = 'IPv6 : ' + (Get-IPv6State) + ' · liaison active sur ' + ($activeOn -join ', ')
        $lblV6State.Text = 'Liaison ms_tcpip6 : activée sur ' + ($activeOn -join ', ')
        $lblV6State.ForeColor = $colWarn
    } else {
        $lblPrivV6.Text = 'IPv6 : désactivé sur les cartes actives'
        $lblV6State.Text = 'Liaison ms_tcpip6 : désactivée sur les cartes actives'
        $lblV6State.ForeColor = $colOk
    }

    $proxy = Get-ProxyState
    if ($proxy.Enabled) {
        $lblPrivProxy.Text = "Proxy : ACTIVÉ -> $($proxy.Server)"
        $lblPrivProxy.ForeColor = $colOk
    } else {
        $lblPrivProxy.Text = 'Proxy : désactivé (trafic direct)'
        $lblPrivProxy.ForeColor = $colMuted
    }

    $lblPrivStatus.Text = 'Diagnostic terminé.'
}

$updateNetwork = {
    $lblNetStatus.Text = "Actualisation de l'IP publique..."
    $form.Refresh()
    $net = Get-PublicNetworkInfo
    if ($net.Ip) {
        $lblPublicIp.Text = $net.Ip
        $detail = @()
        if ($net.Provider) { $detail += $net.Provider }
        if ($net.Country) { $detail += $net.Country }
        $lblPublicDetail.Text = ($detail -join ' · ')
        $lblNetStatus.Text = 'IP publique récupérée.'
    } else {
        $lblPublicIp.Text = 'indisponible'
        $lblPublicDetail.Text = [string]$net.Error
        $lblNetStatus.Text = "Impossible de joindre le service d'IP (connexion ?)."
    }

    $lstIfaces.BeginUpdate()
    try {
        $lstIfaces.Items.Clear()
        foreach ($iface in (Get-NetworkInterfaces)) {
            $item = New-Object System.Windows.Forms.ListViewItem([string]$iface.Interface)
            [void]$item.SubItems.Add([string]$iface.Address)
            [void]$item.SubItems.Add([string]$iface.Mac)
            [void]$lstIfaces.Items.Add($item)
        }
    } finally {
        $lstIfaces.EndUpdate()
    }

    $lstPorts.BeginUpdate()
    try {
        $lstPorts.Items.Clear()
        foreach ($port in (Get-ListeningPorts)) {
            $item = New-Object System.Windows.Forms.ListViewItem([string]$port.Port)
            [void]$item.SubItems.Add([string]$port.Process)
            [void]$item.SubItems.Add([string]$port.Pid)
            [void]$lstPorts.Items.Add($item)
        }
    } finally {
        $lstPorts.EndUpdate()
    }

    $proxy = Get-ProxyState
    if ($proxy.Enabled) {
        $lblProxyState.Text = "Proxy : ACTIVÉ -> $($proxy.Server)"
        $lblProxyState.ForeColor = $colOk
    } else {
        $lblProxyState.Text = 'Proxy : désactivé (trafic direct)'
        $lblProxyState.ForeColor = $colMuted
    }
}

$updateDiagnostics = {
    try {
        $lblDiagStatus.Text = 'Analyse en cours...'
        $form.Refresh()

        $cpuT = Get-CpuTemperature
        if ($null -ne $cpuT) {
            $color = $colOk
            if ($cpuT -ge 85) { $color = $colWarn }
            $lblDiagCpuTemp.Text = "Température CPU : $cpuT °C"
            $lblDiagCpuTemp.ForeColor = $color
        } else {
            $lblDiagCpuTemp.Text = 'Température CPU : indisponible (sonde ACPI absente)'
            $lblDiagCpuTemp.ForeColor = $colMuted
        }

        $gpuT = Get-GpuTemperature
        if ($null -ne $gpuT) {
            $color = $colOk
            if ($gpuT -ge 85) { $color = $colWarn }
            $lblDiagGpuTemp.Text = "Température GPU : $gpuT °C"
            $lblDiagGpuTemp.ForeColor = $color
        } else {
            $lblDiagGpuTemp.Text = 'Température GPU : indisponible'
            $lblDiagGpuTemp.ForeColor = $colMuted
        }

        $gpuName = Get-GpuInfo
        if ($gpuName) { $lblDiagGpu.Text = "GPU : $gpuName" }
        else { $lblDiagGpu.Text = 'GPU : non détecté' }

        $pf = Get-PageFileUsage
        if ($pf.AllocatedMb -gt 0) {
            $lblDiagPf.Text = "Fichier d'échange : $($pf.UsedMb) / $($pf.AllocatedMb) Mo"
        } else {
            $lblDiagPf.Text = "Fichier d'échange : aucun fichier d'échange actif"
        }

        $svc = Get-ServicePressure
        $lblDiagSvc.Text = "Services Windows : $($svc.Total) en cours d'exécution ($($svc.Automatic) en démarrage automatique)"

        $tp = Get-NetworkThroughput
        if ($null -ne $tp.RxMbps) {
            $lblDiagRx.Text = "Réception : $($tp.RxMbps) Mb/s"
            $lblDiagTx.Text = "Émission  : $($tp.TxMbps) Mb/s"
        } else {
            $lblDiagRx.Text = 'Réception : --'
            $lblDiagTx.Text = 'Émission  : --'
        }

        $wifi = Get-WifiInfo
        if ($wifi -and $wifi.Ssid) {
            $lblDiagWifiSsid.Text = "SSID : $($wifi.Ssid)"
            $lblDiagWifiSignal.Text = "Signal : $($wifi.Signal)%"
            $level = 0
            if ($wifi.Signal) { $level = [int]$wifi.Signal }
            if ($level -ge 60) { $lblDiagWifiSignal.ForeColor = $colOk }
            else { $lblDiagWifiSignal.ForeColor = $colWarn }
        } else {
            $lblDiagWifiSsid.Text = 'SSID : -- (pas de Wi-Fi actif)'
            $lblDiagWifiSignal.Text = 'Signal : --'
        }

        & $drawMemChart
        $lblDiagStatus.Text = "Analyse terminée à $(Get-Date -Format 'HH:mm:ss')."
    } catch {
        $errMsg = "Échec de l'analyse : $($_.Exception.Message)"
        $lblDiagStatus.Text = $errMsg
        Write-ToolLog $errMsg
    }
}
# ---------------------------------------------------------------------------
#  Programmes au démarrage : actions
# ---------------------------------------------------------------------------
$btnDisableStartup.Add_Click({
    if ($lstStartup.SelectedItems.Count -eq 0) {
        $lblStartupStatus.Text = 'Aucun élément sélectionné.'
        return
    }
    $s = $lstStartup.SelectedItems[0].Tag
    if (-not $s -or $s.Type -ne 'regkey' -or $s.Enabled -eq $false) {
        $lblStartupStatus.Text = 'Impossible de désactiver cet élément.'
        return
    }
    $name = $s.Name
    $confirm = [System.Windows.Forms.MessageBox]::Show(
        "Désactiver ce programme au démarrage ?`n`nNom : $name`nEmplacement : $($s.Location)",
        'Confirmer la désactivation', 'YesNo', 'Question')
    if ($confirm -ne 'Yes') { return }
    try {
        $disabledName = $script:disabledPrefix + $s.RegName
        if (-not (Test-IsAdmin) -and $s.Location -ne 'HKCU') {
            Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @(
                '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
                "Set-ItemProperty -Path '$($s.RegPath)' -Name '$disabledName' -Value '$($s.Command)' -ErrorAction Stop; Remove-ItemProperty -Path '$($s.RegPath)' -Name '$($s.RegName)' -ErrorAction Stop"
            )
        } else {
            Set-ItemProperty -Path $s.RegPath -Name $disabledName -Value $s.Command -ErrorAction Stop
            Remove-ItemProperty -Path $s.RegPath -Name $s.RegName -ErrorAction Stop
        }
        $lblStartupStatus.Text = "Désactivé : $name"
        & $updateSystem
    } catch {
        $lblStartupStatus.Text = "Échec de la désactivation : $($_.Exception.Message)"
    }
})

$btnEnableStartup.Add_Click({
    if ($lstStartup.SelectedItems.Count -eq 0) {
        $lblStartupStatus.Text = 'Aucun élément sélectionné.'
        return
    }
    $s = $lstStartup.SelectedItems[0].Tag
    if (-not $s -or $s.Type -ne 'regkey' -or $s.Enabled -eq $true) {
        $lblStartupStatus.Text = 'Impossible de réactiver cet élément.'
        return
    }
    $name = $s.Name
    $confirm = [System.Windows.Forms.MessageBox]::Show(
        "Réactiver ce programme au démarrage ?`n`nNom : $name`nEmplacement : $($s.Location)",
        'Confirmer la réactivation', 'YesNo', 'Question')
    if ($confirm -ne 'Yes') { return }
    try {
        $rawName = $s.RawName
        if (-not (Test-IsAdmin) -and $s.Location -ne 'HKCU') {
            Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @(
                '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
                "Set-ItemProperty -Path '$($s.RegPath)' -Name '$name' -Value '$($s.Command)' -ErrorAction Stop; Remove-ItemProperty -Path '$($s.RegPath)' -Name '$rawName' -ErrorAction Stop"
            )
        } else {
            Set-ItemProperty -Path $s.RegPath -Name $name -Value $s.Command -ErrorAction Stop
            Remove-ItemProperty -Path $s.RegPath -Name $rawName -ErrorAction Stop
        }
        $lblStartupStatus.Text = "Réactivé : $name"
        & $updateSystem
    } catch {
        $lblStartupStatus.Text = "Échec de la réactivation : $($_.Exception.Message)"
    }
})

$btnDelStartup.Add_Click({
    if ($lstStartup.SelectedItems.Count -eq 0) {
        $lblStartupStatus.Text = 'Aucun élément sélectionné.'
        return
    }
    $s = $lstStartup.SelectedItems[0].Tag
    if (-not $s) { return }
    $name = $s.Name
    $confirm = [System.Windows.Forms.MessageBox]::Show(
        "Supprimer ce programme du démarrage Windows ?`n`nNom : $name`nEmplacement : $($s.Location)",
        'Confirmer la suppression', 'YesNo', 'Warning')
    if ($confirm -ne 'Yes') { return }
    try {
        if ($s.Type -eq 'regkey') {
            if (-not (Test-IsAdmin) -and $s.Location -ne 'HKCU') {
                Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @(
                    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
                    "Remove-ItemProperty -Path '$($s.RegPath)' -Name '$($s.RegName)' -ErrorAction Stop"
                )
            } else {
                Remove-ItemProperty -Path $s.RegPath -Name $s.RegName -ErrorAction Stop
            }
        } elseif ($s.Type -eq 'folder') {
            Remove-Item -LiteralPath $s.FullPath -Force -ErrorAction Stop
        }
        $lblStartupStatus.Text = "Élément supprimé : $name"
        & $updateSystem
    } catch {
        $lblStartupStatus.Text = "Échec de la suppression : $($_.Exception.Message)"
    }
})

# ---------------------------------------------------------------------------
#  Navigation
# ---------------------------------------------------------------------------
$showTab = {
    param($which)
    $panelMem.Visible = ($which -eq 'mem')
    $panelNet.Visible = ($which -eq 'net')
    $panelSpeed.Visible = ($which -eq 'speed')
    $panelSys.Visible = ($which -eq 'sys')
    $panelPriv.Visible = ($which -eq 'priv')
    $panelDiag.Visible = ($which -eq 'diag')
    $btnTabMem.BackColor = $colPanel
    $btnTabNet.BackColor = $colPanel
    $btnTabSpeed.BackColor = $colPanel
    $btnTabSys.BackColor = $colPanel
    $btnTabPriv.BackColor = $colPanel
    $btnTabDiag.BackColor = $colPanel
    if ($which -eq 'mem') {
        $btnTabMem.BackColor = $colAccent
        & $updateMemory
    }
    if ($which -eq 'net') {
        $btnTabNet.BackColor = $colAccent
        & $updateNetwork
    }
    if ($which -eq 'speed') {
        $btnTabSpeed.BackColor = $colAccent
    }
    if ($which -eq 'sys') {
        $btnTabSys.BackColor = $colAccent
        & $updateSystem
    }
    if ($which -eq 'priv') {
        $btnTabPriv.BackColor = $colAccent
        & $updatePrivacy
    }
    if ($which -eq 'diag') {
        $btnTabDiag.BackColor = $colAccent
        & $updateDiagnostics
        & $drawMemChart
    }
}

$btnTabMem.Add_Click({ & $showTab 'mem' })
$btnTabNet.Add_Click({ & $showTab 'net' })
$btnTabSpeed.Add_Click({ & $showTab 'speed' })
$btnTabSys.Add_Click({ & $showTab 'sys' })
$btnTabPriv.Add_Click({ & $showTab 'priv' })
$btnTabDiag.Add_Click({ & $showTab 'diag' })

# ---------------------------------------------------------------------------
#  Speedtest : lancement et exports
# ---------------------------------------------------------------------------
function Update-SpeedHistoryList {
    $lstSpeedHistory.BeginUpdate()
    try {
        $lstSpeedHistory.Items.Clear()
        foreach ($h in $script:speedHistory) {
            $lat = '--'
            if ($h.LatencyMs) { $lat = "$($h.LatencyMs) ms" }
            $mode = '--'
            if ($h.TestMode) { $mode = [string]$h.TestMode }
            $item = New-Object System.Windows.Forms.ListViewItem([string]$h.Timestamp)
            [void]$item.SubItems.Add([string]$h.DownloadMbps)
            [void]$item.SubItems.Add([string]$h.UploadMbps)
            [void]$item.SubItems.Add($lat)
            [void]$item.SubItems.Add([string]$h.Server)
            [void]$item.SubItems.Add($mode)
            [void]$lstSpeedHistory.Items.Add($item)
        }
    } finally {
        $lstSpeedHistory.EndUpdate()
    }
}

$btnRunSpeedTest.Add_Click({
    $server = [string]$cmbSpeedServer.SelectedItem
    $modeMap = @{ 'Rapide (~10s)' = 'Quick'; 'Standard (~20s)' = 'Standard'; 'Complet (~40s)' = 'Full' }
    $mode = $modeMap[[string]$cmbSpeedMode.SelectedItem]
    if (-not $mode) { $mode = 'Standard' }

    $lblSpeedStatus.Text = 'Test en cours...'
    $lblSpeedStatus.ForeColor = $colMuted
    $lblSpeedProgressText.Text = 'Initialisation...'
    $barSpeedProgress.Value = 0
    $btnRunSpeedTest.Enabled = $false
    $btnSpeedSave.Enabled = $false
    $btnSpeedExportJson.Enabled = $false
    $btnSpeedExportCsv.Enabled = $false
    $btnSpeedClearHistory.Enabled = $false
    $form.Refresh()

    $progressAction = {
        param($p)
        if ($p.Phase -eq 'Latency') {
            $lblSpeedProgressText.Text = 'Mesure de la latence...'
        } elseif ($p.Phase -eq 'Download') {
            $lblSpeedProgressText.Text = ('Téléchargement... {0}%' -f $p.Percent)
        } elseif ($p.Phase -eq 'Upload') {
            $lblSpeedProgressText.Text = ('Envoi... {0}%' -f $p.Percent)
        } else {
            $lblSpeedProgressText.Text = 'Terminé'
        }
        if ($null -ne $p.Percent) {
            $value = [int]$p.Percent
            if ($value -lt 0) { $value = 0 }
            if ($value -gt 100) { $value = 100 }
            $barSpeedProgress.Value = $value
        }
        [System.Windows.Forms.Application]::DoEvents()
    }

    $result = $null
    try {
        $result = Invoke-SpeedTest -Server $server -TestMode $mode -Progress $progressAction
    } catch {
        $result = [pscustomobject]@{
            DownloadMbps = 0
            UploadMbps   = 0
            LatencyMs    = $null
            Server       = $server
            Endpoint     = ''
            Error        = $_.Exception.Message
            TestMode     = $mode
            Timestamp    = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
        }
    } finally {
        $btnRunSpeedTest.Enabled = $true
        $btnSpeedSave.Enabled = $true
        $btnSpeedExportJson.Enabled = $true
        $btnSpeedExportCsv.Enabled = $true
        $btnSpeedClearHistory.Enabled = $true
    }

    $lblSpeedDownload.Text = ('Téléchargement : {0} Mb/s' -f $result.DownloadMbps)
    $lblSpeedUpload.Text = ('Envoi : {0} Mb/s' -f $result.UploadMbps)
    if ($result.LatencyMs) {
        $lblSpeedLatency.Text = ('Latence : {0} ms' -f $result.LatencyMs)
    } else {
        $lblSpeedLatency.Text = 'Latence : --'
    }
    $lblSpeedServerUsed.Text = ('Serveur : {0} ({1})' -f $result.Endpoint, $result.TestMode)

    if ($result.DownloadMbps -gt 0 -or $result.UploadMbps -gt 0) {
        $entry = [pscustomobject]@{
            Timestamp    = (Get-Date -Format 'dd/MM/yyyy HH:mm:ss')
            DownloadMbps = $result.DownloadMbps
            UploadMbps   = $result.UploadMbps
            LatencyMs    = $result.LatencyMs
            Server       = $result.Server
            TestMode     = $result.TestMode
        }
        [void]$script:speedHistory.Add($entry)
        if ($chkSpeedAutoSave.Checked) { Save-SpeedHistory }
        Update-SpeedHistoryList
    }

    $barSpeedProgress.Value = 100
    if ($result.Error) {
        $lblSpeedStatus.Text = "Erreur : $($result.Error)"
        $lblSpeedStatus.ForeColor = $colWarn
    } else {
        $lblSpeedStatus.Text = "Test terminé à $(Get-Date -Format 'HH:mm:ss')."
        $lblSpeedStatus.ForeColor = $colOk
    }
})
$btnSpeedSave.Add_Click({
    try {
        $desktop = [Environment]::GetFolderPath('Desktop')
        $target = Join-Path $desktop ('speedtest-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt')
        $lines = @()
        $lines += "Speedtest Results - $(Get-Date -Format 'dd/MM/yyyy HH:mm:ss')"
        $lines += '==========================================='
        $lines += ''
        foreach ($h in $script:speedHistory) {
            $lat = '--'
            if ($h.LatencyMs) { $lat = "$($h.LatencyMs) ms" }
            $mode = '--'
            if ($h.TestMode) { $mode = [string]$h.TestMode }
            $lines += "$($h.Timestamp) | DL: $($h.DownloadMbps) Mb/s | UL: $($h.UploadMbps) Mb/s | Latency: $lat | Server: $($h.Server) | Mode: $mode"
        }
        [System.IO.File]::WriteAllLines($target, [string[]]$lines, [System.Text.Encoding]::UTF8)
        $lblSpeedStatus.Text = "Résultats enregistrés : $target"
        [void][System.Windows.Forms.MessageBox]::Show("Résultats enregistrés sur le Bureau :`n$target", 'Enregistré', 'OK', 'Information')
    } catch {
        $lblSpeedStatus.Text = "Échec de l'enregistrement : $($_.Exception.Message)"
    }
})

$btnSpeedExportJson.Add_Click({
    try {
        $desktop = [Environment]::GetFolderPath('Desktop')
        $target = Join-Path $desktop ('speedtest-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.json')
        $json = '[]'
        if ($script:speedHistory.Count -gt 0) {
            $json = $script:speedHistory | ConvertTo-Json -Depth 4
        }
        [System.IO.File]::WriteAllText($target, $json, (New-Object System.Text.UTF8Encoding($false)))
        $lblSpeedStatus.Text = "JSON exporté : $target"
        [void][System.Windows.Forms.MessageBox]::Show("JSON exporté sur le Bureau :`n$target", 'Exporté', 'OK', 'Information')
    } catch {
        $lblSpeedStatus.Text = "Échec export JSON : $($_.Exception.Message)"
    }
})

$btnSpeedExportCsv.Add_Click({
    try {
        $desktop = [Environment]::GetFolderPath('Desktop')
        $target = Join-Path $desktop ('speedtest-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.csv')
        $lines = @()
        $lines += 'Timestamp,DownloadMbps,UploadMbps,LatencyMs,Server,TestMode'
        foreach ($h in $script:speedHistory) {
            $lat = ''
            if ($h.LatencyMs) { $lat = [string]$h.LatencyMs }
            $mode = ''
            if ($h.TestMode) { $mode = [string]$h.TestMode }
            $lines += "$($h.Timestamp),$($h.DownloadMbps),$($h.UploadMbps),$lat,$($h.Server),$mode"
        }
        [System.IO.File]::WriteAllLines($target, [string[]]$lines, [System.Text.Encoding]::UTF8)
        $lblSpeedStatus.Text = "CSV exporté : $target"
        [void][System.Windows.Forms.MessageBox]::Show("CSV exporté sur le Bureau :`n$target", 'Exporté', 'OK', 'Information')
    } catch {
        $lblSpeedStatus.Text = "Échec export CSV : $($_.Exception.Message)"
    }
})

$btnSpeedClearHistory.Add_Click({
    $confirm = [System.Windows.Forms.MessageBox]::Show("Effacer tout l'historique des speedtests ?", 'Confirmer', 'YesNo', 'Warning')
    if ($confirm -eq 'Yes') {
        $script:speedHistory.Clear()
        Save-SpeedHistory
        $lstSpeedHistory.Items.Clear()
        $lblSpeedStatus.Text = 'Historique effacé.'
    }
})

# ---------------------------------------------------------------------------
#  Mémoire : actions
# ---------------------------------------------------------------------------
$btnRefreshMem.Add_Click({ & $updateMemory })

$btnTrimMem.Add_Click({
    $lblMemStatus.Text = 'Libération de la mémoire de travail...'
    $form.Refresh()
    $result = Invoke-WorkingSetTrim
    & $updateMemory
    $lblMemStatus.Text = ('{0} processus nettoyés · environ {1:N0} Mo libérés.' -f $result.Processes, $result.FreedMb)
})

$btnPurgeMem.Add_Click({
    if (-not (Test-IsAdmin)) {
        $answer = [System.Windows.Forms.MessageBox]::Show(
            "La purge du cache système demande les droits administrateur.`nRelancer l'outil en tant qu'administrateur ?",
            'Droits requis', 'YesNo', 'Question')
        if ($answer -eq 'Yes') {
            try {
                Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @(
                    '-NoProfile', '-ExecutionPolicy', 'Bypass',
                    '-File', ('"' + $PSCommandPath + '"'), '-PurgeStandby'
                )
                $lblMemStatus.Text = "Demande d'élévation envoyée."
            } catch {
                $lblMemStatus.Text = 'Élévation refusée.'
            }
        }
        return
    }
    $before = (Get-MemorySnapshot).FreeMb
    $ok = $false
    try { $ok = [MemTool]::PurgeStandbyList() } catch { $ok = $false }
    $after = (Get-MemorySnapshot).FreeMb
    & $updateMemory
    if ($ok) {
        $lblMemStatus.Text = ('Cache système purgé · environ {0:N0} Mo libérés.' -f ($after - $before))
    } else {
        $lblMemStatus.Text = "La purge a échoué (privilège indisponible)."
    }
})

$btnExportMem.Add_Click({
    try {
        $desktop = [Environment]::GetFolderPath('Desktop')
        $target = Join-Path $desktop ('rapport-memoire-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt')
        [void](Export-MemoryReport -Path $target)
        $lblMemStatus.Text = "Rapport enregistré : $target"
        [void][System.Windows.Forms.MessageBox]::Show("Rapport enregistré sur le Bureau :`n$target", 'Export', 'OK', 'Information')
    } catch {
        $lblMemStatus.Text = "Échec de l'export : $($_.Exception.Message)"
    }
})

$txtFilter.Add_TextChanged({ & $updateMemory })

$cmbInterval.Add_SelectedIndexChanged({
    try {
        $label = [string]$cmbInterval.SelectedItem
        $seconds = [int]($label.Replace(' s', ''))
        if ($seconds -lt 1) { $seconds = 1 }
        $timer.Interval = $seconds * 1000
        Save-AppConfig -Interval $cmbInterval.SelectedIndex -Threshold ([int]$numThreshold.Value)
    } catch { }
})

$numThreshold.Add_ValueChanged({
    Save-AppConfig -Interval $cmbInterval.SelectedIndex -Threshold ([int]$numThreshold.Value)
})

# ---------------------------------------------------------------------------
#  Réseau : actions
# ---------------------------------------------------------------------------
$btnRefreshIp.Add_Click({ & $updateNetwork })

$btnTestConn.Add_Click({
    $lblNetStatus.Text = 'Test de connexion en cours...'
    $form.Refresh()
    $conn = Invoke-ConnectivityTest
    $parts = @()
    if ($conn.Internet) { $parts += 'Internet : OUI' } else { $parts += 'Internet : NON' }
    if ($null -ne $conn.LatencyMs) { $parts += ('latence {0} ms' -f $conn.LatencyMs) }
    if ($conn.Dns) { $parts += 'DNS : OK' } else { $parts += 'DNS : échec' }
    $lblNetStatus.Text = ($parts -join ' · ')
})

$flushDnsAction = {
    try {
        $out = & ipconfig /flushdns 2>&1
        return ([string]($out | Out-String)).Trim()
    } catch {
        return "échec : $($_.Exception.Message)"
    }
}

$btnFlushDns.Add_Click({
    $null = & $flushDnsAction
    $lblNetStatus.Text = 'Cache DNS vidé.'
})

$btnCopyIp.Add_Click({
    $text = [string]$lblPublicIp.Text
    if ($text -and $text -ne '—' -and $text -ne 'indisponible') {
        try {
            [System.Windows.Forms.Clipboard]::SetText($text)
            $lblNetStatus.Text = 'IP copiée dans le presse-papiers.'
        } catch {
            $lblNetStatus.Text = "Copie impossible : $($_.Exception.Message)"
        }
    } else {
        $lblNetStatus.Text = "Aucune IP à copier : actualisez d'abord."
    }
})

$btnProxyOn.Add_Click({
    $hostValue = $txtHost.Text.Trim()
    $portValue = $txtPort.Text.Trim()
    $portNumber = 0
    if (-not [int]::TryParse($portValue, [ref]$portNumber) -or $portNumber -lt 1 -or $portNumber -gt 65535) {
        [void][System.Windows.Forms.MessageBox]::Show('Port invalide.', 'Proxy', 'OK', 'Warning')
        return
    }
    if ([string]::IsNullOrWhiteSpace($hostValue)) {
        [void][System.Windows.Forms.MessageBox]::Show('Hôte invalide.', 'Proxy', 'OK', 'Warning')
        return
    }
    $server = $hostValue + ':' + $portNumber
    if ($cmbType.SelectedItem -eq 'SOCKS5') { $server = 'socks=' + $server }
    try {
        $state = Set-ProxyState -Enabled -Server $server
        $lblProxyState.Text = "Proxy : ACTIVÉ -> $($state.Server)"
        $lblProxyState.ForeColor = $colOk
        $lblNetStatus.Text = 'Proxy appliqué. Les applications déjà ouvertes peuvent devoir être relancées.'
    } catch {
        $lblNetStatus.Text = "Échec de l'application du proxy : $($_.Exception.Message)"
    }
})

$btnProxyOff.Add_Click({
    try {
        [void](Set-ProxyState)
        $lblProxyState.Text = 'Proxy : désactivé (trafic direct)'
        $lblProxyState.ForeColor = $colMuted
        $lblNetStatus.Text = 'Proxy désactivé : retour à la connexion directe.'
    } catch {
        $lblNetStatus.Text = "Échec de la désactivation : $($_.Exception.Message)"
    }
})
# ---------------------------------------------------------------------------
#  Système : actions
# ---------------------------------------------------------------------------
$btnEmptyTrash.Add_Click({
    $lblSysStatus.Text = 'Vidage de la corbeille...'
    $form.Refresh()
    $result = Clear-Recycle
    if ($result.Ok) { $lblSysStatus.Text = ('Corbeille vidée · environ {0:N0} Mo.' -f $result.FreedMb) }
    else { $lblSysStatus.Text = "La corbeille n'a pas pu être vidée entièrement." }
    & $updateSystem
})

$btnCleanTemp.Add_Click({
    $lblSysStatus.Text = 'Nettoyage des fichiers temporaires...'
    $form.Refresh()
    $result = Clear-TempFiles
    $lblSysStatus.Text = ('{0} fichiers supprimés · environ {1:N1} Mo.' -f $result.Files, $result.FreedMb)
    & $updateSystem
})

$btnFlushDns2.Add_Click({
    $null = & $flushDnsAction
    $lblSysStatus.Text = 'Cache DNS vidé.'
})

# ---------------------------------------------------------------------------
#  Confidentialité : actions
# ---------------------------------------------------------------------------
$applyDns = {
    param([string]$profile)
    if (-not (Test-IsAdmin)) {
        try {
            Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @(
                '-NoProfile', '-ExecutionPolicy', 'Bypass',
                '-File', ('"' + $PSCommandPath + '"'), '-SetDns', $profile
            )
            $lblPrivStatus.Text = "Demande d'élévation envoyée ($profile)."
        } catch {
            $lblPrivStatus.Text = 'Élévation refusée.'
        }
        return
    }
    $count = 0
    if ($profile -eq 'cloudflare') {
        $count = Set-DnsServers -Servers @('1.1.1.1', '1.0.0.1')
        $null = Enable-DnsOverHttps -Provider 'cloudflare'
    } elseif ($profile -eq 'quad9') {
        $count = Set-DnsServers -Servers @('9.9.9.9', '149.112.112.112')
        $null = Enable-DnsOverHttps -Provider 'quad9'
    } else {
        $count = Set-DnsServers
    }
    $lblPrivStatus.Text = "Configuration DNS appliquée sur $count interface(s)."
    & $updatePrivacy
    $lblPrivStatus.Text = "Configuration DNS appliquée sur $count interface(s)."
}

$applyIPv6 = {
    param([string]$mode)
    if (-not (Test-IsAdmin)) {
        try {
            Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @(
                '-NoProfile', '-ExecutionPolicy', 'Bypass',
                '-File', ('"' + $PSCommandPath + '"'), '-SetIPv6', $mode
            )
            $lblV6Status.Text = "Demande d'élévation envoyée."
        } catch {
            $lblV6Status.Text = 'Élévation refusée.'
        }
        return
    }
    $count = 0
    if ($mode -eq 'off') { $count = Set-IPv6Binding -Disable }
    else { $count = Set-IPv6Binding }
    & $updatePrivacy
    if ($mode -eq 'off') { $lblV6Status.Text = "IPv6 désactivé sur $count carte(s)." }
    else { $lblV6Status.Text = "IPv6 réactivé sur $count carte(s)." }
}

$btnPrivRefresh.Add_Click({ & $updatePrivacy })
$btnDnsCloudflare.Add_Click({ & $applyDns 'cloudflare' })
$btnDnsQuad9.Add_Click({ & $applyDns 'quad9' })
$btnDnsAuto.Add_Click({ & $applyDns 'auto' })
$btnV6Off.Add_Click({ & $applyIPv6 'off' })
$btnV6On.Add_Click({ & $applyIPv6 'on' })

$applyPrivateMode = {
    $proxyApplied = 'non'
    $hostValue = $txtHost.Text.Trim()
    $portValue = $txtPort.Text.Trim()
    $portNumber = 0
    if ($hostValue -ne '' -and [int]::TryParse($portValue, [ref]$portNumber) -and $portNumber -ge 1 -and $portNumber -le 65535) {
        $server = $hostValue + ':' + $portNumber
        if ($cmbType.SelectedItem -eq 'SOCKS5') { $server = 'socks=' + $server }
        try {
            [void](Set-ProxyState -Enabled -Server $server)
            $proxyApplied = $server
        } catch {
            $proxyApplied = 'échec'
        }
    }

    if (-not (Test-IsAdmin)) {
        try {
            Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @(
                '-NoProfile', '-ExecutionPolicy', 'Bypass',
                '-File', ('"' + $PSCommandPath + '"'), '-PrivateMode'
            )
            $lblVerdict.Text = "Proxy : $proxyApplied · demande d'élévation envoyée pour DNS/DoH/IPv6."
            $lblVerdict.ForeColor = $colAccent
        } catch {
            $lblVerdict.Text = "Élévation refusée : seul le proxy a été appliqué ($proxyApplied)."
            $lblVerdict.ForeColor = $colWarn
        }
        return
    }

    $count = Set-DnsServers -Servers @('1.1.1.1', '1.0.0.1')
    $doh = Enable-DnsOverHttps -Provider 'cloudflare'
    $cut = Set-IPv6Binding -Disable
    try { $null = & ipconfig /flushdns 2>$null } catch { }
    & $updatePrivacy
    $lblVerdict.Text = "Mode privé : proxy=$proxyApplied · DNS=$count · DoH=$doh · IPv6 coupé=$cut"
    $lblVerdict.ForeColor = $colOk
}

$btnPrivateMode.Add_Click({ & $applyPrivateMode })

$btnLeakTest.Add_Click({
    $lblVerdict.Text = 'Test en cours...'
    $lblVerdict.ForeColor = $colMuted
    $form.Refresh()
    $leak = Test-PrivacyLeaks
    if ($leak.Passed -eq $leak.Total) {
        $lblVerdict.Text = "Cohérent : $($leak.Passed)/$($leak.Total) · IP $($leak.Ip) · DNS $($leak.Resolver)"
        $lblVerdict.ForeColor = $colOk
    } else {
        $lblVerdict.Text = "Fuites détectées ($($leak.Passed)/$($leak.Total)) : " + ($leak.Issues -join ' ')
        $lblVerdict.ForeColor = $colWarn
    }
})

# ---------------------------------------------------------------------------
#  Diagnostic : analyse et exports
# ---------------------------------------------------------------------------
$btnDiagAnalyze.Add_Click({ & $updateDiagnostics })

function Get-DiagnosticLines {
    $cpuT = Get-CpuTemperature
    $gpuT = Get-GpuTemperature
    $gpuName = Get-GpuInfo
    $cpuInfo = Get-CpuInfo
    $bat = Get-BatteryInfo
    $pf = Get-PageFileUsage
    $svc = Get-ServicePressure
    $tp = Get-NetworkThroughput
    $wifi = Get-WifiInfo
    $sys = Get-SystemSnapshot
    $net = Get-PublicNetworkInfo
    $snap = Get-MemorySnapshot

    $lines = New-Object System.Collections.Generic.List[string]
    $lines.Add('Diagnostic système — Outil Mémoire, Réseau & Système')
    $lines.Add("Généré le $(Get-Date -Format 'dd/MM/yyyy HH:mm:ss')")
    $lines.Add('')
    $lines.Add("Machine : $env:COMPUTERNAME")
    $lines.Add("Système : $($sys.Os) build $($sys.Build)")
    if ($cpuInfo) {
        $lines.Add("Processeur : $($cpuInfo.Name) · $($cpuInfo.Cores) cœurs · $($cpuInfo.Logical) threads · $($cpuInfo.MaxClock) MHz")
    }
    $lines.Add("Charge CPU : $($sys.Cpu) %")
    $lines.Add("Mémoire : $($snap.UsedMb) / $($snap.TotalMb) Mo ($($snap.Percent) %)")
    $lines.Add("Engagée : $($snap.CommitMb) Mo")
    $lines.Add("Disque C: : $($sys.DiskFreeGb) / $($sys.DiskTotalGb) Go libres")
    if ($bat) { $lines.Add("Batterie : $($bat.Charge) % · $($bat.Status)") }
    if ($null -ne $cpuT) { $lines.Add("Température CPU : $cpuT °C") } else { $lines.Add('Température CPU : indisponible') }
    if ($null -ne $gpuT) { $lines.Add("Température GPU : $gpuT °C") } else { $lines.Add('Température GPU : indisponible') }
    if ($gpuName) { $lines.Add("GPU : $gpuName") }
    $lines.Add("Fichier d'échange : $($pf.UsedMb) / $($pf.AllocatedMb) Mo")
    $lines.Add("Services Windows : $($svc.Total) en cours ($($svc.Automatic) auto)")
    if ($wifi -and $wifi.Ssid) { $lines.Add("Wi-Fi : $($wifi.Ssid) · signal $($wifi.Signal)%") }
    if ($null -ne $tp.RxMbps) { $lines.Add("Débit réseau : v $($tp.RxMbps) Mb/s · ^ $($tp.TxMbps) Mb/s") }
    if ($net.Ip) { $lines.Add("IP publique : $($net.Ip) · $($net.Provider) ($($net.Country))") }
    $lines.Add('')
    $lines.Add('Historique mémoire (60 s) :')
    for ($i = 0; $i -lt $script:memHistory.Count; $i++) {
        $ts = (Get-Date).AddSeconds(-($script:memHistory.Count - 1 - $i)).ToString('HH:mm:ss')
        $lines.Add(('{0}  {1,5:N1} %' -f $ts, $script:memHistory[$i]))
    }
    $lines.Add('')
    $lines.Add('— Généré par Outil Mémoire, Réseau & Système.')
    return $lines
}

$btnDiagExport.Add_Click({
    try {
        $lblDiagStatus.Text = 'Génération du rapport...'
        $form.Refresh()
        $lines = Get-DiagnosticLines
        $rows = New-Object System.Text.StringBuilder
        foreach ($line in $lines) {
            if ($line -eq '') {
                [void]$rows.Append('<tr><td colspan="2">&nbsp;</td></tr>')
            } else {
                [void]$rows.Append('<div>' + [System.Net.WebUtility]::HtmlEncode($line) + '</div>')
            }
        }
        $body = $rows.ToString()
        $html = "<!doctype html><html lang='fr'><head><meta charset='utf-8'><title>Diagnostic - Outil Memoire, Reseau et Systeme</title><style>body{font-family:Segoe UI,Arial,sans-serif;background:#16181c;color:#e8eaee;padding:24px;margin:0;font-size:13px}div{padding:2px 0;border-bottom:1px solid #22262e}h1{font-size:20px}</style></head><body><h1>Diagnostic système</h1>" + $body + '</body></html>'

        $desktop = [Environment]::GetFolderPath('Desktop')
        $target = Join-Path $desktop ('diagnostic-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.html')
        [System.IO.File]::WriteAllText($target, $html, (New-Object System.Text.UTF8Encoding($false)))
        $lblDiagStatus.Text = "Diagnostic enregistré : $target"
        Show-Toast -Title 'Diagnostic exporté' -Body ("Enregistré sur le Bureau :`n" + (Split-Path -Leaf $target)) -Icon Info
        [void][System.Windows.Forms.MessageBox]::Show("Diagnostic HTML enregistré sur le Bureau :`n$target", 'Diagnostic', 'OK', 'Information')
    } catch {
        $errMsg = "Échec de l'export : $($_.Exception.Message)"
        $lblDiagStatus.Text = $errMsg
        Write-ToolLog $errMsg
    }
})

$btnDiagExportPdf.Add_Click({
    try {
        $lblDiagStatus.Text = 'Génération du PDF...'
        $form.Refresh()
        $lines = Get-DiagnosticLines
        $desktop = [Environment]::GetFolderPath('Desktop')
        $target = Join-Path $desktop ('diagnostic-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.pdf')
        Export-DiagnosticPdf -Path $target -Lines ([string[]]$lines)
        $lblDiagStatus.Text = "PDF enregistré : $target"
        Show-Toast -Title 'PDF exporté' -Body ("Enregistré sur le Bureau :`n" + (Split-Path -Leaf $target)) -Icon Info
        [void][System.Windows.Forms.MessageBox]::Show("PDF enregistré sur le Bureau :`n$target", 'Export PDF', 'OK', 'Information')
    } catch {
        $errMsg = "Échec de l'export PDF : $($_.Exception.Message)"
        $lblDiagStatus.Text = $errMsg
        Write-ToolLog $errMsg
    }
})

# ---------------------------------------------------------------------------
#  Minuteur, réglages persistants et lancement
# ---------------------------------------------------------------------------
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 2000
$timer.Add_Tick({
    try {
        if ($panelMem.Visible) { & $updateMemory }
    } catch {
        Write-ToolLog "Minuteur : $($_.Exception.Message)"
    }
})

Load-SpeedHistory
Update-SpeedHistoryList

$savedConfig = Get-AppConfig
if ($cmbInterval.Items.Count -gt $savedConfig.Interval) { $cmbInterval.SelectedIndex = $savedConfig.Interval }
$numThreshold.Value = $savedConfig.Threshold

$form.Add_Shown({
    try {
        & $updateMemory
        $proxy = Get-ProxyState
        if ($proxy.Enabled) {
            $lblProxyState.Text = "Proxy : ACTIVÉ -> $($proxy.Server)"
            $lblProxyState.ForeColor = $colOk
        } else {
            $lblProxyState.Text = 'Proxy : désactivé (trafic direct)'
        }
        & $updateSystem
        $timer.Start()
    } catch {
        Write-ToolLog "Démarrage : $($_.Exception.Message)"
    }
})

$form.Add_FormClosed({
    try { $timer.Stop() } catch { }
})

try {
    [void]$form.ShowDialog()
} catch {
    $msg = "Erreur d'interface : $($_.Exception.Message)"
    Write-ToolLog $msg
    try { [void][System.Windows.Forms.MessageBox]::Show($msg, 'Erreur', 'OK', 'Error') } catch { }
}
