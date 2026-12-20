<#
.SYNOPSIS
  Claude 桌面端多账号：每个账号一个独立窗口（可同时开），会话列表一键/自动同步，记忆共享。

.DESCRIPTION
  原理（参考 heyroute-ai/claude-session-restore）：
  - 对话正文和记忆都在 %USERPROFILE%\.claude（与账号无关），所有窗口天然共用一份。
  - 桌面端 Code 标签的会话列表按 「数据目录 / 账号」 隔离：
        <数据目录>\claude-code-sessions\<账号uuid>\<组织uuid>\local_*.json
    每个 local_*.json 只是指针，指向 .claude\projects\<项目>\<cliSessionId>.jsonl。
  - 给每个账号一个独立的 --user-data-dir，就能同时开多个互不干扰的窗口。
  - 同步 = 把所有数据目录里的会话指针合并，拷进每个窗口当前登录的账号目录。
    跨账号拷贝时清空 bridgeSessionIds（它指向源账号的服务端会话）。

.EXAMPLE
  ClaudeMulti.ps1                 # 打开控制台窗口
  ClaudeMulti.ps1 status
  ClaudeMulti.ps1 launch 2        # 打开账号2（启动前自动把其他账号的会话同步进来）
  ClaudeMulti.ps1 launch all
  ClaudeMulti.ps1 sync -DryRun    # 只预览
  ClaudeMulti.ps1 sync
  ClaudeMulti.ps1 undo            # 撤销上一次同步
  ClaudeMulti.ps1 install         # 安装到 %USERPROFILE%\ClaudeProfiles 并创建快捷方式
#>
param(
  [Parameter(Position = 0)]
  [ValidateSet('gui', 'status', 'launch', 'sync', 'undo', 'install', 'uninstall')]
  [string]$Command = 'gui',
  [Parameter(Position = 1)][string]$Target = 'all',
  [switch]$DryRun,
  [switch]$NoSync,
  [switch]$Pause
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$ToolHome = if ($env:CLAUDEMULTI_HOME) { $env:CLAUDEMULTI_HOME } else { Join-Path $env:USERPROFILE 'ClaudeProfiles' }
$ConfigPath = Join-Path $ToolHome 'accounts.json'
$StatePath = Join-Path $ToolHome 'sync-state.json'
$BackupRoot = Join-Path $ToolHome 'backups'
$ClaudeDir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $env:USERPROFILE '.claude' }
$ProjectsDir = Join-Path $ClaudeDir 'projects'
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false
$KeepBackups = 30
$script:LogSink = $null
$script:DefaultDirCache = $null

if (-not ('ClaudeMultiJson' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Text;

// Reads and patches members at the top level of a JSON object. Everything we
// do not touch stays byte-for-byte, because the registry format is undocumented.
public static class ClaudeMultiJson
{
    static Dictionary<string, int[]> Index(string s, out int close)
    {
        var map = new Dictionary<string, int[]>();
        int i = 0;
        Ws(s, ref i);
        if (i >= s.Length || s[i] != '{') throw new FormatException("not a JSON object");
        i++;
        while (true)
        {
            Ws(s, ref i);
            if (i < s.Length && s[i] == '}') break;
            if (i >= s.Length || s[i] != '"') throw new FormatException("member name expected at " + i);
            int ks = i;
            i = SkipString(s, i);
            string key = s.Substring(ks + 1, i - ks - 2);
            Ws(s, ref i);
            if (i >= s.Length || s[i] != ':') throw new FormatException("':' expected at " + i);
            i++;
            Ws(s, ref i);
            int vs = i;
            i = SkipValue(s, i);
            map[key] = new int[] { vs, i };
            Ws(s, ref i);
            if (i < s.Length && s[i] == ',') { i++; continue; }
            if (i < s.Length && s[i] == '}') break;
            throw new FormatException("',' or '}' expected at " + i);
        }
        close = i;
        return map;
    }

    // Raw JSON text of each requested top-level member that exists.
    public static Dictionary<string, string> Read(string s, string[] keys)
    {
        int close;
        var map = Index(s, out close);
        var result = new Dictionary<string, string>();
        foreach (var k in keys)
        {
            int[] r;
            if (map.TryGetValue(k, out r)) result[k] = s.Substring(r[0], r[1] - r[0]);
        }
        return result;
    }

    // values: member name -> raw JSON text. Existing members are replaced in place, missing ones appended.
    public static string Patch(string s, Dictionary<string, string> values)
    {
        int close;
        var map = Index(s, out close);
        var edits = new List<KeyValuePair<int[], string>>();
        var added = new StringBuilder();
        foreach (var kv in values)
        {
            int[] r;
            if (map.TryGetValue(kv.Key, out r)) { edits.Add(new KeyValuePair<int[], string>(r, kv.Value)); continue; }
            if (map.Count > 0 || added.Length > 0) added.Append(',');
            added.Append('"').Append(kv.Key).Append("\":").Append(kv.Value);
        }
        edits.Sort((a, b) => a.Key[0].CompareTo(b.Key[0]));
        var outp = new StringBuilder(s.Length + 64);
        int pos = 0;
        foreach (var e in edits)
        {
            outp.Append(s, pos, e.Key[0] - pos).Append(e.Value);
            pos = e.Key[1];
        }
        outp.Append(s, pos, close - pos).Append(added.ToString()).Append(s, close, s.Length - close);
        return outp.ToString();
    }

    public static string DecodeString(string raw)
    {
        if (raw == null || raw.Length < 2 || raw[0] != '"') return null;
        var sb = new StringBuilder(raw.Length);
        for (int i = 1; i < raw.Length - 1; i++)
        {
            char c = raw[i];
            if (c != '\\') { sb.Append(c); continue; }
            char n = raw[++i];
            switch (n)
            {
                case 'n': sb.Append('\n'); break;
                case 'r': sb.Append('\r'); break;
                case 't': sb.Append('\t'); break;
                case 'b': sb.Append('\b'); break;
                case 'f': sb.Append('\f'); break;
                case 'u': sb.Append((char)Convert.ToInt32(raw.Substring(i + 1, 4), 16)); i += 4; break;
                default: sb.Append(n); break;
            }
        }
        return sb.ToString();
    }

    static void Ws(string s, ref int i)
    {
        while (i < s.Length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n' || s[i] == '﻿')) i++;
    }

    static int SkipString(string s, int i)
    {
        for (i++; i < s.Length; i++)
        {
            if (s[i] == '\\') { i++; continue; }
            if (s[i] == '"') return i + 1;
        }
        throw new FormatException("unterminated string");
    }

    static int SkipValue(string s, int i)
    {
        if (i >= s.Length) throw new FormatException("value expected");
        char c = s[i];
        if (c == '"') return SkipString(s, i);
        if (c == '{' || c == '[')
        {
            int depth = 0;
            while (i < s.Length)
            {
                c = s[i];
                if (c == '"') { i = SkipString(s, i); continue; }
                if (c == '{' || c == '[') depth++;
                else if ((c == '}' || c == ']') && --depth == 0) return i + 1;
                i++;
            }
            throw new FormatException("unterminated container");
        }
        while (i < s.Length && ",}] \t\r\n".IndexOf(s[i]) < 0) i++;
        return i;
    }
}
'@
}

# ---------------------------------------------------------------- helpers

function Write-Log([string]$Message, [string]$Color = 'Gray') {
  if ($script:LogSink) { & $script:LogSink $Message } else { Write-Host $Message -ForegroundColor $Color }
}

# The app keeps its files open, so read with full sharing.
function Read-Text([string]$Path) {
  $fs = New-Object IO.FileStream($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'ReadWrite, Delete')
  try { return (New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8, $true)).ReadToEnd() } finally { $fs.Dispose() }
}

# BOM-less UTF-8, like the app writes; temp file + rename so a reader never sees half a file.
function Write-Text([string]$Path, [string]$Text) {
  $tmp = "$Path.cm-tmp"
  [IO.File]::WriteAllText($tmp, $Text, $Utf8NoBom)
  Move-Item -LiteralPath $tmp -Destination $Path -Force
}

function Get-ContentStamp([string]$Text) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try { return [Convert]::ToBase64String($sha.ComputeHash($Utf8NoBom.GetBytes($Text))) }
  finally { $sha.Dispose() }
}

function Set-JsonMembers([string]$Text, [hashtable]$Values) {
  $d = New-Object 'System.Collections.Generic.Dictionary[string,string]'
  foreach ($k in $Values.Keys) { $d[$k] = [string]$Values[$k] }
  return [ClaudeMultiJson]::Patch($Text, $d)
}

function Get-JsonString([string]$Text, [string]$Key) {
  $v = [ClaudeMultiJson]::Read($Text, [string[]]@($Key))
  if ($v.ContainsKey($Key)) { return [ClaudeMultiJson]::DecodeString($v[$Key]) }
  return $null
}

# ---------------------------------------------------------------- profiles

function Get-ClaudePackage {
  try { return Get-AppxPackage -Name 'Claude' -ErrorAction Stop | Select-Object -First 1 } catch { return $null }
}

# Where the app keeps the default profile. The MSIX build moved it out of
# %APPDATA%\Claude into %LOCALAPPDATA%\Claude-Data\claude_<publisher>, and may move it again.
function Find-DefaultDataDir {
  if ($script:DefaultDirCache) { return $script:DefaultDirCache }
  $cands = New-Object System.Collections.Generic.List[string]
  $pkg = Get-ClaudePackage
  if ($pkg) {
    $cands.Add((Join-Path $env:LOCALAPPDATA ('Claude-Data\claude_' + $pkg.PackageFamilyName.Split('_')[-1])))
    $cands.Add((Join-Path $env:LOCALAPPDATA ('Packages\' + $pkg.PackageFamilyName + '\LocalCache\Roaming\Claude')))
  }
  Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Claude-Data') -Directory -ErrorAction SilentlyContinue |
    ForEach-Object { $cands.Add($_.FullName) }
  $cands.Add((Join-Path $env:APPDATA 'Claude'))
  $found = $cands | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'config.json') } | Select-Object -First 1
  if (-not $found) { $found = Join-Path $env:APPDATA 'Claude' }
  $script:DefaultDirCache = $found
  return $found
}

function Get-DefaultConfigText {
  $cfg = [ordered]@{
    note     = '可以改 label（显示名）。isDefault 的那个用 Claude 原本的数据目录（dataDir=auto 自动查找），其余每个账号一个独立目录。'
    profiles = @(
      [ordered]@{ name = '1'; label = '账号1'; isDefault = $true; dataDir = 'auto' },
      [ordered]@{ name = '2'; label = '账号2'; isDefault = $false; dataDir = '%USERPROFILE%\ClaudeProfiles\profiles\account2' },
      [ordered]@{ name = '3'; label = '账号3'; isDefault = $false; dataDir = '%USERPROFILE%\ClaudeProfiles\profiles\account3' }
    )
  }
  return ($cfg | ConvertTo-Json -Depth 5)
}

function Get-Profiles {
  param([switch]$ReadOnly)
  if (Test-Path -LiteralPath $ConfigPath) { $text = Read-Text $ConfigPath }
  else {
    $text = Get-DefaultConfigText
    if (-not $ReadOnly) {
      New-Item -ItemType Directory -Force -Path $ToolHome | Out-Null
      Write-Text $ConfigPath $text
    }
  }
  $cfg = $text | ConvertFrom-Json
  $list = @(foreach ($p in $cfg.profiles) {
      $isDefault = [bool]($p.PSObject.Properties['isDefault'] -and $p.isDefault)
      $dir = [string]$p.dataDir
      if ($isDefault -and ($dir -eq '' -or $dir -eq 'auto')) { $dir = Find-DefaultDataDir }
      $label = if ($p.label) { [string]$p.label } else { "账号$($p.name)" }
      [pscustomobject]@{
        Name      = [string]$p.name
        Label     = $label
        IsDefault = $isDefault
        DataDir   = [IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables($dir))
      }
    })
  $dupes = $list | Group-Object { $_.DataDir.ToLowerInvariant() } | Where-Object Count -gt 1
  if ($dupes) { throw "accounts.json 里有多个账号用了同一个数据目录：$($dupes[0].Name)" }
  return $list
}

function Select-Profiles([object[]]$Profiles, [string]$Which) {
  if (-not $Which -or $Which -eq 'all') { return $Profiles }
  $hit = @($Profiles | Where-Object { $_.Name -eq $Which -or $_.Label -eq $Which })
  if (-not $hit) { throw "没有叫 「$Which」 的账号（可用：$(($Profiles | ForEach-Object Name) -join ', ')）" }
  return $hit
}

# Chromium holds <user-data-dir>\lockfile open exclusively while that profile runs.
function Test-ProfileRunning([string]$DataDir) {
  $lock = Join-Path $DataDir 'lockfile'
  if (-not (Test-Path -LiteralPath $lock)) { return $false }
  try { ([IO.File]::Open($lock, 'Open', 'ReadWrite', 'None')).Dispose(); return $false } catch { return $true }
}

# Authoritative signed-in account: config.json's lastKnownAccountUuid (the file also
# holds token caches, so only that one member is read).
function Get-AccountId([string]$DataDir) {
  $f = Join-Path $DataDir 'config.json'
  if (-not (Test-Path -LiteralPath $f)) { return $null }
  try { return Get-JsonString (Read-Text $f) 'lastKnownAccountUuid' } catch { return $null }
}

function Add-State($p) {
  $acct = Get-AccountId $p.DataDir
  $n = 0
  if ($acct) {
    $d = Join-Path $p.DataDir "claude-code-sessions\$acct"
    if ([IO.Directory]::Exists($d)) { $n = [IO.Directory]::GetFiles($d, 'local_*.json', 'AllDirectories').Length }
  }
  $p | Add-Member -NotePropertyName Running -NotePropertyValue (Test-ProfileRunning $p.DataDir) -Force
  $p | Add-Member -NotePropertyName AccountId -NotePropertyValue $acct -Force
  $p | Add-Member -NotePropertyName Sessions -NotePropertyValue $n -Force
  return $p
}

function Get-MemoryStats {
  $projects = 0; $files = 0
  if ([IO.Directory]::Exists($ProjectsDir)) {
    foreach ($d in [IO.Directory]::GetDirectories($ProjectsDir)) {
      try {
        $m = Join-Path $d 'memory'
        if ([IO.Directory]::Exists($m)) {
          $n = [IO.Directory]::GetFiles($m, '*.md').Length
          if ($n -gt 0) { $projects++; $files += $n }
        }
      } catch {}
    }
  }
  [pscustomobject]@{ Dir = $ClaudeDir; Projects = $projects; Files = $files }
}

# ---------------------------------------------------------------- registry

$EntryKeys = [string[]]@('cliSessionId', 'lastActivityAt', 'isArchived', 'title', 'bridgeSessionIds')

function Read-Entry([string]$Path, [string]$AccountId) {
  $name = [IO.Path]::GetFileName($Path)
  try { $json = Read-Text $Path; $v = [ClaudeMultiJson]::Read($json, $EntryKeys) }
  catch { return [pscustomobject]@{ Name = $name; Path = $Path; Valid = $false } }
  $last = [long]0
  if ($v.ContainsKey('lastActivityAt')) { [void][long]::TryParse($v['lastActivityAt'], [ref]$last) }
  $cli = $null; $title = $null; $bridge = '[]'
  if ($v.ContainsKey('cliSessionId')) { $cli = [ClaudeMultiJson]::DecodeString($v['cliSessionId']) }
  if ($v.ContainsKey('title')) { $title = [ClaudeMultiJson]::DecodeString($v['title']) }
  if ($v.ContainsKey('bridgeSessionIds')) { $bridge = $v['bridgeSessionIds'] }
  [pscustomobject]@{
    Name      = $name
    Path      = $Path
    Valid     = $true
    Stamp     = Get-ContentStamp $json
    AccountId = $AccountId
    Cli       = $cli
    Title     = $title
    Last      = $last
    Archived  = ($v.ContainsKey('isArchived') -and $v['isArchived'] -eq 'true')
    Bridge    = $bridge
  }
}

# <data dir>\claude-code-sessions\<account uuid>\<org uuid>\local_*.json
function Read-Registry([string]$DataDir) {
  $root = Join-Path $DataDir 'claude-code-sessions'
  $accounts = New-Object System.Collections.ArrayList
  if (-not [IO.Directory]::Exists($root)) { return , $accounts }
  foreach ($accDir in [IO.Directory]::GetDirectories($root)) {
    $accId = [IO.Path]::GetFileName($accDir)
    if ($accId -notmatch '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$') { continue }
    $leaves = New-Object System.Collections.ArrayList
    foreach ($leafDir in [IO.Directory]::GetDirectories($accDir)) {
      $entries = @(foreach ($f in [IO.Directory]::GetFiles($leafDir, 'local_*.json')) { Read-Entry $f $accId })
      $last = ($entries | Where-Object Valid | Measure-Object -Property Last -Maximum).Maximum
      [void]$leaves.Add([pscustomobject]@{ Id = [IO.Path]::GetFileName($leafDir); Dir = $leafDir; Entries = $entries; Last = [long]$last })
    }
    [void]$accounts.Add([pscustomobject]@{ Id = $accId; Dir = $accDir; Leaves = $leaves })
  }
  return , $accounts
}

function Get-TranscriptIndex {
  $set = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
  if (-not [IO.Directory]::Exists($ProjectsDir)) { return , $set }
  foreach ($d in [IO.Directory]::GetDirectories($ProjectsDir)) {
    # Project slugs of deep folders push transcript paths past MAX_PATH; retry with the \\?\ form.
    foreach ($dir in @($d, "\\?\$d")) {
      try {
        foreach ($f in [IO.Directory]::GetFiles($dir, '*.jsonl')) { [void]$set.Add([IO.Path]::GetFileNameWithoutExtension($f)) }
        break
      } catch {}
    }
  }
  return , $set
}

# Which session files each profile+account had after the last sync. A file that
# was there and is now gone was deleted in that window, so sync must not re-add it.
function Read-SyncState {
  $state = @{}
  if (Test-Path -LiteralPath $StatePath) {
    $obj = Read-Text $StatePath | ConvertFrom-Json
    foreach ($prop in $obj.PSObject.Properties) {
      $set = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
      foreach ($n in @($prop.Value)) { [void]$set.Add([string]$n) }
      $state[$prop.Name] = $set
    }
  }
  return $state
}

function Save-SyncState([hashtable]$State) {
  $out = [ordered]@{}
  foreach ($k in ($State.Keys | Sort-Object)) { $out[$k] = [string[]]@($State[$k] | Sort-Object) }
  Write-Text $StatePath ($out | ConvertTo-Json -Depth 3 -Compress)
}

function New-BackupRun {
  $dir = Join-Path $BackupRoot (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  return $dir
}

function Remove-OldBackups {
  $runs = @(Get-ChildItem -LiteralPath $BackupRoot -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '^\d{8}-\d{6}-\d{3}$' } | Sort-Object Name -Descending)
  if ($runs.Count -gt $KeepBackups) { $runs[$KeepBackups..($runs.Count - 1)] | Remove-Item -Recurse -Force }
}

# ---------------------------------------------------------------- sync

function Invoke-SessionLock([scriptblock]$Action) {
  $mutex = New-Object System.Threading.Mutex($false, 'Local\ClaudeMulti.Sync')
  $owned = $false
  try {
    try { $owned = $mutex.WaitOne(120000) }
    catch [System.Threading.AbandonedMutexException] { $owned = $true }
    if (-not $owned) { throw '另一次 Claude 同步尚未结束，请稍后重试。' }
    & $Action
  }
  finally {
    if ($owned) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
  }
}

function Read-CheckedEntry($Entry) {
  $text = Read-Text $Entry.Path
  if ((Get-ContentStamp $text) -cne $Entry.Stamp) { throw 'Claude 会话已更新，请重新预览。' }
  return $text
}

# The replacement lives next to the destination, on the same volume. Its
# timestamp and digest are known before the receipt or any session is committed.
function Add-StagedEntry($Staged, $Owner, $Item, [string]$Text) {
  $tmp = Join-Path ([IO.Path]::GetDirectoryName($Item.path)) ('.relay-' + [guid]::NewGuid().ToString('N') + '.tmp')
  [void]$Staged.Add([pscustomobject]@{ Temp = $tmp; Owner = $Owner; Item = $Item })
  [IO.File]::WriteAllText($tmp, $Text, $Utf8NoBom)
  $Item.content = Get-ContentStamp $Text
  $Item.written = [string][IO.File]::GetLastWriteTimeUtc($tmp).Ticks
}

function Submit-SessionEntries($Staged, [string]$Run) {
  $path = Join-Path $Run 'manifest.json'
  $receipt = @{ version = 2; items = @($Staged | ForEach-Object Item) }
  Write-Text $path ($receipt | ConvertTo-Json -Depth 4)
  $count = 0
  try {
    foreach ($change in $Staged) {
      $it = $change.Item
      $dir = $change.Owner.DataDir
      if ((Get-AccountId $dir) -ne $it.account) { throw '登录账号已变化。' }
      if ($it.action -eq 'add') {
        # Never overwrite a file Claude has just created.
        [IO.File]::Move($change.Temp, $it.path)
      }
      else {
        if ((Test-ProfileRunning $dir) -or (Get-ContentStamp (Read-Text $it.path)) -cne $it.original) {
          throw '目标窗口已启动或会话有更新。'
        }
        [IO.File]::Replace($change.Temp, $it.path, [NullString]::Value)
      }
      $count++
    }
  }
  catch {
    $reason = $_.Exception.Message
    if ($count) {
      $receipt.items = @($receipt.items[0..($count-1)])
      Write-Text $path ($receipt | ConvertTo-Json -Depth 4)
      throw "Claude 部分同步，已写入 $count 项，可撤销。$reason"
    }
    Rename-Item -LiteralPath $path -NewName 'manifest.cancelled.json'
    throw "本次未写入会话。$reason"
  }
}

function Invoke-Sync {
  param([string[]]$Only, [switch]$DryRun)
  Invoke-SessionLock {
    $profiles = @(Get-Profiles -ReadOnly:$DryRun | ForEach-Object { Add-State $_ })
    foreach ($p in $profiles) { $p | Add-Member -NotePropertyName Accounts -NotePropertyValue (Read-Registry $p.DataDir) -Force }
    $index = Get-TranscriptIndex
    # Converted imports are shared only by explicit Relay selections.
    $manual = @{}
    $manualPath = Join-Path $ToolHome 'relay-manual.json'
    if (Test-Path -LiteralPath $manualPath) {
      $scoped = Read-Text $manualPath | ConvertFrom-Json
      foreach ($prop in $scoped.PSObject.Properties) { $manual[$prop.Name] = $true }
    }
    $state = Read-SyncState
    Write-Log $(if ($DryRun) { '== 预览同步（不写入任何文件）==' } else { '== 同步会话列表 ==' }) Cyan

    # Every non-archived session on this machine whose transcript is here; newest copy wins.
    $best = @{}
    $known = @{}
    $conflicts = @{}
    foreach ($p in $profiles) {
      $total = 0; $missing = 0
      foreach ($a in $p.Accounts) {
        foreach ($l in $a.Leaves) {
          foreach ($e in $l.Entries) {
            if (-not $e.Valid -or -not $e.Cli) { continue }
            if ($manual.ContainsKey($e.Cli)) { continue }
            $total++
            if ($known.ContainsKey($e.Name) -and $known[$e.Name] -ne $e.Cli) { $conflicts[$e.Name] = $true }
            $known[$e.Name] = $e.Cli
            if (-not $index.Contains($e.Cli)) { $missing++; continue }
            if ($e.Archived) { continue }
            $cur = $best[$e.Name]
            if ($null -eq $cur -or $e.Last -gt $cur.Last) { $best[$e.Name] = $e }
          }
        }
      }
      if ($missing -gt 0) { Write-Log "  [$($p.Name)] $($p.Label)：$missing/$total 个会话的对话正文不在本机 $ProjectsDir（远程/SSH 会话或已删除），不参与同步" DarkGray }
    }
    foreach ($name in $conflicts.Keys) { $best.Remove($name) }
    if ($conflicts.Count) { Write-Log "  已跳过 $($conflicts.Count) 个文件名相同但会话编号不同的记录" Yellow }
    Write-Log "  本机可同步的会话共 $($best.Count) 个" DarkGray

    $run = $null
    $staged = New-Object System.Collections.ArrayList
    $sumAdd = 0; $sumUpd = 0
    try {
      foreach ($p in $profiles) {
        if ($Only -and $Only -notcontains $p.Name) { continue }
        $tag = "[$($p.Name)] $($p.Label)"
        if (-not $p.AccountId) { Write-Log "$tag：还没登录，跳过（先打开这个窗口登录）" Yellow; continue }
        $acc = $p.Accounts | Where-Object { $_.Id -eq $p.AccountId } | Select-Object -First 1
        $leaf = $null
        if ($acc) { $leaf = $acc.Leaves | Sort-Object Last -Descending | Select-Object -First 1 }
        if (-not $leaf) { Write-Log "$tag：这个账号还没开过 Code 会话，跳过（在它的 Code 标签里随便新建一个会话，再同步）" Yellow; continue }

        $have = @{}
        foreach ($l in $acc.Leaves) { foreach ($e in $l.Entries) { $have[$e.Name] = $e } }
        $seen = $state["$($p.Name)|$($p.AccountId)"]
        $adds = New-Object System.Collections.ArrayList
        $upds = New-Object System.Collections.ArrayList
        $waiting = 0; $deleted = 0
        foreach ($name in $best.Keys) {
          $src = $best[$name]
          $mine = $have[$name]
          if (-not $mine) {
            if ($seen -and $seen.Contains($name)) { $deleted++ } else { [void]$adds.Add($src) }
          }
          elseif ($mine.Valid -and $src.Cli -eq $mine.Cli -and $src.Last -gt $mine.Last -and $src.Path -ne $mine.Path) {
            if ($p.Running) { $waiting++ } else { [void]$upds.Add([pscustomobject]@{ Src = $src; Dst = $mine }) }
          }
        }

        $msg = "$tag：新增 $($adds.Count) 个，更新 $($upds.Count) 个"
        if ($waiting) { $msg += "，另有 $waiting 个标题/进度待更新（窗口开着，关掉后再同步）" }
        if ($deleted) { $msg += "，$deleted 个在这个账号里删掉或撤销过的不再加回" }
        Write-Log $msg $(if ($adds.Count + $upds.Count) { 'Green' } else { 'Gray' })
        foreach ($e in ($adds | Sort-Object Last -Descending | Select-Object -First 5)) { Write-Log "     + $($e.Title)" DarkGray }
        if ($adds.Count -gt 5) { Write-Log "     … 共 $($adds.Count) 个" DarkGray }
        if ($DryRun -or ($adds.Count + $upds.Count) -eq 0) { continue }

        if (-not $run) { $run = New-BackupRun }
        foreach ($src in $adds) {
          $text = Read-CheckedEntry $src
          # bridgeSessionIds name server-side sessions of the source account; only that account can use them.
          if ($src.AccountId -ne $p.AccountId) { $text = Set-JsonMembers $text @{ bridgeSessionIds = '[]' } }
          $dest = Join-Path $leaf.Dir $src.Name
          Add-StagedEntry $staged $p ([pscustomobject]@{
            profile = $p.Name; account = $p.AccountId; action = 'add'; path = $dest; backup = $null
            content = ''; written = ''
          }) $text
          $have[$src.Name] = $src
        }
        foreach ($u in $upds) {
          $bk = Join-Path $run (Join-Path $p.Name $u.Dst.Name)
          New-Item -ItemType Directory -Force -Path (Split-Path $bk) | Out-Null
          Copy-Item -LiteralPath $u.Dst.Path -Destination $bk -Force
          # Newer title/progress from the other window; archive state and bridge ids stay this account's own.
          $keep = @{ isArchived = $(if ($u.Dst.Archived) { 'true' } else { 'false' }) }
          if ($u.Src.AccountId -ne $p.AccountId) { $keep.bridgeSessionIds = $u.Dst.Bridge }
          if ((Get-ContentStamp (Read-Text $bk)) -cne $u.Dst.Stamp) { throw '备份时目标会话已变化。' }
          $text = Set-JsonMembers (Read-CheckedEntry $u.Src) $keep
          Add-StagedEntry $staged $p ([pscustomobject]@{
            profile = $p.Name; account = $p.AccountId; action = 'update'; path = $u.Dst.Path; backup = $bk
            content = ''; original = $u.Dst.Stamp; written = ''
          }) $text
        }
        $sumAdd += $adds.Count; $sumUpd += $upds.Count
        if ($p.Running) { Write-Log "     这个窗口正开着：完全退出（含托盘图标）再打开，新会话才会出现" Yellow }
        $p | Add-Member -NotePropertyName Have -NotePropertyValue $have -Force
      }

      if ($DryRun) { return }
      if ($staged.Count) { Submit-SessionEntries $staged $run }
    }
    finally {
      foreach ($change in $staged) {
        if ([IO.File]::Exists($change.Temp)) { Remove-Item -LiteralPath $change.Temp -Force }
      }
    }
    foreach ($p in $profiles) {
      if (-not $p.AccountId) { continue }
      $names = if ($p.PSObject.Properties['Have']) { $p.Have.Keys } else {
        @($p.Accounts | Where-Object { $_.Id -eq $p.AccountId } | ForEach-Object { $_.Leaves } | ForEach-Object { $_.Entries } | ForEach-Object Name)
      }
      # Union, not replace: a name seen once and missing now stays marked as deleted.
      $key = "$($p.Name)|$($p.AccountId)"
      $set = $state[$key]
      if (-not $set) { $set = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase) }
      foreach ($n in $names) { [void]$set.Add([string]$n) }
      $state[$key] = $set
    }
    Save-SyncState $state
    if ($run) {
      Remove-OldBackups
      Write-Log "完成：共新增 $sumAdd 个、更新 $sumUpd 个。撤销记录：$run" Green
    }
    else { Write-Log '已经是最新，没有要改的。' Green }
  }
}

function Invoke-Undo { Invoke-SessionLock { Restore-SessionList } }

function Restore-SessionList {
  $runDir = Get-ChildItem -LiteralPath $BackupRoot -Directory -ErrorAction SilentlyContinue |
    Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'manifest.json') } | Sort-Object Name -Descending | Select-Object -First 1
  if (-not $runDir) { Write-Log '没有可撤销的同步记录。' Yellow; return }
  $batch = Read-Text (Join-Path $runDir.FullName 'manifest.json') | ConvertFrom-Json
  $items = @($batch.items)
  $profiles = @(Get-Profiles -ReadOnly | ForEach-Object { Add-State $_ })
  $busy = @($profiles | Where-Object { $_.Running -and ($items.profile -contains $_.Name) } | ForEach-Object Label)
  if ($busy) { throw "请先完全退出这些窗口再撤销：$($busy -join '、')" }

  # Validate the entire receipt before changing the first window. Older
  # receipts still carry path and time, but have no recorded content digest.
  foreach ($it in $items) {
    $owners = @($profiles | Where-Object { $_.Name -eq $it.profile })
    if ($owners.Count -ne 1 -or -not $it.account -or $owners[0].AccountId -ne $it.account) {
      throw '备份对应的 Claude 账号已变化。请先恢复原账号，再撤销同步。'
    }
    $base = Join-Path $owners[0].DataDir "claude-code-sessions\$($it.account)"
    $file = [IO.FileInfo]([string]$it.path)
    if ($file.Directory.Parent.FullName -ne $base -or $file.Name -notlike 'local_*.json' -or
        $it.action -notin @('add','update') -or -not $it.written -or ($batch.version -ge 2 -and -not $it.content)) {
      throw '备份记录与账号会话目录不一致，未执行撤销。'
    }
    if ($it.action -eq 'update') {
      $backup = Join-Path $runDir.FullName (Join-Path $owners[0].Name $file.Name)
      if ($it.backup -ne $backup -or -not [IO.File]::Exists($backup) -or
          ($batch.version -ge 2 -and -not $it.original) -or
          ($it.original -and (Get-ContentStamp (Read-Text $backup)) -cne $it.original)) {
        throw 'Claude 会话备份缺失或内容已变化，未执行撤销。'
      }
    }
  }

  # A partial commit may have ended before sync-state.json was updated.
  # Remember removed copies in that case as well.
  $state = Read-SyncState
  foreach ($it in $items) {
    if ($it.action -ne 'add' -or -not [IO.File]::Exists($it.path)) { continue }
    $key = "$($it.profile)|$($it.account)"
    if (-not $state.ContainsKey($key)) {
      $state[$key] = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    }
    [void]$state[$key].Add([IO.Path]::GetFileName($it.path))
  }
  Save-SyncState $state
  $done = 0; $changed = 0
  foreach ($it in $items) {
    if (-not [IO.File]::Exists($it.path)) { continue }
    # Leave alone anything Claude has written to since the sync.
    if ([string](Get-Item -LiteralPath $it.path).LastWriteTimeUtc.Ticks -ne $it.written) { $changed++; continue }
    if ($it.content -and (Get-ContentStamp (Read-Text $it.path)) -cne $it.content) { $changed++; continue }
    if ($it.action -eq 'add') { Remove-Item -LiteralPath $it.path -Force }
    else { Copy-Item -LiteralPath $it.backup -Destination $it.path -Force }
    $done++
  }
  Rename-Item -LiteralPath (Join-Path $runDir.FullName 'manifest.json') -NewName 'manifest.undone.json'
  $msg = "已撤销 $($runDir.Name) 的同步：还原 $done 个文件"
  if ($changed) { $msg += "；$changed 个之后被 Claude 改过，保留不动" }
  Write-Log $msg Green
}

# ---------------------------------------------------------------- launch

function Get-Launcher {
  $alias = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\claude-desktop.exe'
  if (Test-Path -LiteralPath $alias) { return $alias }
  $squirrel = Join-Path $env:LOCALAPPDATA 'AnthropicClaude\claude.exe'
  if (Test-Path -LiteralPath $squirrel) { return $squirrel }
  throw '找不到 Claude 桌面端（claude-desktop.exe）。请先安装 Claude。'
}

function Start-ClaudeProfile($p) {
  $exe = Get-Launcher
  if ($p.IsDefault) { Start-Process -FilePath $exe; return }
  if (-not (Test-Path -LiteralPath $p.DataDir)) { New-Item -ItemType Directory -Force -Path $p.DataDir | Out-Null }
  Start-Process -FilePath $exe -ArgumentList ('--user-data-dir="{0}"' -f $p.DataDir)
}

function Invoke-Launch([string]$Which, [switch]$NoSync) {
  $targets = @(Select-Profiles @(Get-Profiles | ForEach-Object { Add-State $_ }) $Which)
  $closed = @($targets | Where-Object { -not $_.Running } | ForEach-Object Name)
  # The app reads its session list at startup, so a closed window is the moment to sync into it.
  if ($closed -and -not $NoSync) {
    try { Invoke-Sync -Only $closed } catch { Write-Log "同步失败（不影响打开）：$($_.Exception.Message)" Yellow }
  }
  foreach ($p in $targets) {
    Write-Log $(if ($p.Running) { "切到 [$($p.Name)] $($p.Label)" } else { "打开 [$($p.Name)] $($p.Label)" }) Cyan
    Start-ClaudeProfile $p
    if ($targets.Count -gt 1) { Start-Sleep -Milliseconds 1200 }
  }
}

# ---------------------------------------------------------------- status

function Show-Status {
  $m = Get-MemoryStats
  Write-Host ''
  Write-Host "记忆 / 对话正文：$($m.Dir)" -ForegroundColor Cyan
  Write-Host "  所有窗口共用这一份（$($m.Projects) 个项目有记忆，共 $($m.Files) 个记忆文件），不需要同步，实时共享。" -ForegroundColor DarkGray
  Write-Host ''
  $profiles = @(Get-Profiles | ForEach-Object { Add-State $_ })
  foreach ($p in $profiles) {
    $run = if ($p.Running) { '运行中' } else { '未打开' }
    $acct = if ($p.AccountId) { $p.AccountId.Substring(0, 8) } else { '未登录' }
    Write-Host ("[{0}] {1,-8} {2,-4}  登录 {3,-8}  会话 {4,4}   {5}" -f $p.Name, $p.Label, $run, $acct, $p.Sessions, $p.DataDir)
  }
  $same = $profiles | Where-Object AccountId | Group-Object AccountId | Where-Object Count -gt 1
  foreach ($g in $same) { Write-Host "注意：$(($g.Group | ForEach-Object Label) -join ' 和 ') 登录的是同一个账号" -ForegroundColor Yellow }
  Write-Host ''
}

# ---------------------------------------------------------------- install

function New-Shortcut([string]$Path, [string]$Arguments, [string]$Icon, [string]$Description) {
  # WScript.Shell saves through the ANSI code page, so a Chinese file name fails; save under an ASCII name and rename.
  $tmp = Join-Path $env:TEMP ("cm-{0}.lnk" -f [guid]::NewGuid().ToString('N'))
  $sh = New-Object -ComObject WScript.Shell
  $lnk = $sh.CreateShortcut($tmp)
  $lnk.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $lnk.Arguments = $Arguments
  $lnk.WorkingDirectory = $ToolHome
  if ($Icon) { $lnk.IconLocation = "$Icon,0" }
  $lnk.Save()
  Move-Item -LiteralPath $tmp -Destination $Path -Force
  # The tooltip would go through the same ANSI path, so set it through the Unicode shell API.
  try {
    $link = (New-Object -ComObject Shell.Application).NameSpace((Split-Path $Path)).ParseName((Split-Path $Path -Leaf)).GetLink
    $link.Description = $Description
    $link.Save()
  } catch {}
}

function Invoke-Install {
  New-Item -ItemType Directory -Force -Path $ToolHome | Out-Null
  $script = Join-Path $ToolHome 'ClaudeMulti.ps1'
  if ($PSCommandPath -and ([IO.Path]::GetFullPath($PSCommandPath) -ne [IO.Path]::GetFullPath($script))) {
    Copy-Item -LiteralPath $PSCommandPath -Destination $script -Force
    $readme = Join-Path (Split-Path $PSCommandPath) 'README.md'
    if (Test-Path -LiteralPath $readme) { Copy-Item -LiteralPath $readme -Destination (Join-Path $ToolHome 'README.md') -Force }
  }
  $icon = Join-Path $ToolHome 'claude.ico'
  $pkg = Get-ClaudePackage
  if ($pkg) {
    $src = Join-Path $pkg.InstallLocation 'app\resources\Tray-Win32.ico'
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination $icon -Force }
  }
  if (-not (Test-Path -LiteralPath $icon)) { $icon = $null }
  $profiles = @(Get-Profiles)

  $run = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
  $desktop = [Environment]::GetFolderPath('Desktop')
  $menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Claude 多账号'
  New-Item -ItemType Directory -Force -Path $menu | Out-Null
  $made = New-Object System.Collections.ArrayList
  $add = {
    param($name, $arguments, $desc, $onDesktop)
    $dirs = @($menu); if ($onDesktop) { $dirs += $desktop }
    foreach ($d in $dirs) {
      $path = Join-Path $d "$name.lnk"
      New-Shortcut $path $arguments $icon $desc
      [void]$made.Add($path)
    }
  }
  & $add 'Claude 多账号控制台' "$run gui" '查看三个账号、打开窗口、同步会话' $true
  foreach ($p in $profiles) {
    $safe = ($p.Label -replace '[\\/:*?"<>|]', '_')
    & $add "Claude - $safe" "$run launch $($p.Name)" "打开 $($p.Label)（先自动同步会话）" $true
  }
  & $add 'Claude - 全部打开' "$run launch all" '同时打开所有账号' $true
  & $add 'Claude - 一键同步' "-NoProfile -ExecutionPolicy Bypass -File `"$script`" sync -Pause" '把所有账号的会话列表同步一遍' $false
  Write-Text (Join-Path $ToolHome 'shortcuts.txt') (($made | Sort-Object -Unique) -join "`r`n")

  Write-Log "已安装到 $ToolHome" Green
  Write-Log "桌面和开始菜单（Claude 多账号）里已经有快捷方式：控制台、各账号、全部打开、一键同步。" Green
  Show-Status
}

function Invoke-Uninstall {
  $list = Join-Path $ToolHome 'shortcuts.txt'
  if (Test-Path -LiteralPath $list) {
    foreach ($path in (Read-Text $list) -split "`r?`n") { if ($path -and (Test-Path -LiteralPath $path)) { Remove-Item -LiteralPath $path -Force } }
    Remove-Item -LiteralPath $list -Force
  }
  $menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Claude 多账号'
  if ((Test-Path -LiteralPath $menu) -and -not (Get-ChildItem -LiteralPath $menu)) { Remove-Item -LiteralPath $menu }
  Write-Log "快捷方式已删除。账号数据（$ToolHome\profiles）和备份保留未动。" Green
}

# ---------------------------------------------------------------- console window

function Invoke-UiAction([scriptblock]$Body) {
  $script:UiForm.UseWaitCursor = $true
  $script:UiBar.Enabled = $false
  try { & $Body } catch { Write-Log ('出错：' + $_.Exception.Message) }
  finally {
    $script:UiBar.Enabled = $true
    $script:UiForm.UseWaitCursor = $false
    Update-UiList -Force
  }
}

function Update-UiList([switch]$Force) {
  $profiles = @(Get-Profiles | ForEach-Object { Add-State $_ })
  $sig = ($profiles | ForEach-Object { "$($_.Name)|$($_.Label)|$($_.Running)|$($_.AccountId)|$($_.Sessions)" }) -join ';'
  if (-not $Force -and $sig -eq $script:UiSig) { return }
  $script:UiSig = $sig
  $selected = if ($script:UiList.SelectedItems.Count) { $script:UiList.SelectedItems[0].Tag } else { $null }
  $script:UiList.BeginUpdate()
  $script:UiList.Items.Clear()
  foreach ($p in $profiles) {
    $item = New-Object System.Windows.Forms.ListViewItem("[$($p.Name)] $($p.Label)")
    [void]$item.SubItems.Add($(if ($p.Running) { '● 运行中' } else { '○ 未打开' }))
    [void]$item.SubItems.Add($(if ($p.AccountId) { $p.AccountId.Substring(0, 8) } else { '未登录' }))
    [void]$item.SubItems.Add([string]$p.Sessions)
    [void]$item.SubItems.Add($p.DataDir)
    $item.Tag = $p.Name
    if ($p.Running) { $item.ForeColor = [System.Drawing.Color]::FromArgb(0, 120, 60) }
    [void]$script:UiList.Items.Add($item)
    if ($p.Name -eq $selected) { $item.Selected = $true }
  }
  $script:UiList.EndUpdate()
  $m = Get-MemoryStats
  $script:UiInfo.Text = "记忆和对话正文：$($m.Dir)`r`n" +
  "  所有窗口共用这一份（$($m.Projects) 个项目有记忆，共 $($m.Files) 个记忆文件）—— 任何账号记下的东西，其他账号立刻能用，不需要同步。`r`n" +
  "会话列表按账号隔离：用这里（或快捷方式）打开某个账号时，会先自动把其他账号的会话同步进去；窗口开着时同步的，重启那个窗口后出现。"
}

function Show-Console {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $ui = New-Object System.Drawing.Font('Microsoft YaHei UI', 9.5)

  $form = New-Object System.Windows.Forms.Form
  $form.Text = 'Claude 多账号控制台'
  $form.ClientSize = New-Object System.Drawing.Size(940, 600)
  $form.MinimumSize = New-Object System.Drawing.Size(720, 480)
  $form.StartPosition = 'CenterScreen'
  $form.Font = $ui
  $icon = Join-Path $ToolHome 'claude.ico'
  if (Test-Path -LiteralPath $icon) { $form.Icon = New-Object System.Drawing.Icon($icon) }

  $layout = New-Object System.Windows.Forms.TableLayoutPanel
  $layout.Dock = 'Fill'
  $layout.ColumnCount = 1
  $layout.RowCount = 4
  $layout.Padding = New-Object System.Windows.Forms.Padding(12)
  [void]$layout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::AutoSize)))
  [void]$layout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Absolute, 130)))
  [void]$layout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::AutoSize)))
  [void]$layout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Percent, 100)))
  $form.Controls.Add($layout)

  $info = New-Object System.Windows.Forms.Label
  $info.AutoSize = $true
  $info.MaximumSize = New-Object System.Drawing.Size(900, 0)
  $info.Margin = New-Object System.Windows.Forms.Padding(0, 0, 0, 10)
  $layout.Controls.Add($info, 0, 0)

  $list = New-Object System.Windows.Forms.ListView
  $list.View = 'Details'
  $list.FullRowSelect = $true
  $list.MultiSelect = $false
  $list.HideSelection = $false
  $list.Dock = 'Fill'
  foreach ($col in @(@('账号', 150), @('状态', 90), @('当前登录', 100), @('会话数', 70), @('数据目录', 480))) { [void]$list.Columns.Add($col[0], $col[1]) }
  $layout.Controls.Add($list, 0, 1)

  $bar = New-Object System.Windows.Forms.FlowLayoutPanel
  $bar.AutoSize = $true
  $bar.Dock = 'Fill'
  $bar.Margin = New-Object System.Windows.Forms.Padding(0, 10, 0, 10)
  $layout.Controls.Add($bar, 0, 2)

  $log = New-Object System.Windows.Forms.TextBox
  $log.Multiline = $true
  $log.ReadOnly = $true
  $log.ScrollBars = 'Vertical'
  $log.Dock = 'Fill'
  $log.BackColor = [System.Drawing.Color]::White
  $layout.Controls.Add($log, 0, 3)

  $script:UiForm = $form; $script:UiList = $list; $script:UiBar = $bar; $script:UiInfo = $info; $script:UiLog = $log; $script:UiSig = ''
  $script:LogSink = { param($m) $script:UiLog.AppendText($m + "`r`n"); [System.Windows.Forms.Application]::DoEvents() }

  $button = {
    param($text, $action, [bool]$primary)
    $b = New-Object System.Windows.Forms.Button
    $b.Text = $text
    $b.AutoSize = $true
    $b.Padding = New-Object System.Windows.Forms.Padding(8, 3, 8, 3)
    if ($primary) { $b.Font = New-Object System.Drawing.Font($ui, [System.Drawing.FontStyle]::Bold) }
    $b.Add_Click($action)
    $script:UiBar.Controls.Add($b)
  }
  $openSelected = {
    if (-not $script:UiList.SelectedItems.Count) { Write-Log '先在上面选一个账号。'; return }
    $name = $script:UiList.SelectedItems[0].Tag
    Invoke-UiAction { Invoke-Launch $name }
  }
  & $button '打开所选账号' $openSelected $true
  & $button '全部打开' { Invoke-UiAction { Invoke-Launch 'all' } } $true
  & $button '一键同步' { Invoke-UiAction { Invoke-Sync } } $true
  & $button '预览同步' { Invoke-UiAction { Invoke-Sync -DryRun } } $false
  & $button '撤销上次同步' {
    $ok = [System.Windows.Forms.MessageBox]::Show('撤销上一次同步拷进去的会话？（需要先关掉相关窗口）', '撤销同步', 'YesNo', 'Question')
    if ($ok -eq 'Yes') { Invoke-UiAction { Invoke-Undo } }
  } $false
  & $button '改账号名' { Start-Process notepad.exe -ArgumentList "`"$ConfigPath`"" } $false
  & $button '备份目录' { New-Item -ItemType Directory -Force -Path $BackupRoot | Out-Null; Start-Process explorer.exe -ArgumentList "`"$BackupRoot`"" } $false
  $list.Add_DoubleClick($openSelected)

  $timer = New-Object System.Windows.Forms.Timer
  $timer.Interval = 3000
  $timer.Add_Tick({ if ($script:UiBar.Enabled) { try { Update-UiList } catch {} } })
  $form.Add_Shown({
      Update-UiList -Force
      Write-Log '双击账号或点 「打开所选账号」 打开；新账号第一次打开需要在它的窗口里登录（建议用邮箱验证码登录）。'
      $timer.Start()
    })
  [void]$form.ShowDialog()
  $timer.Dispose()
}

# ---------------------------------------------------------------- main

try {
  switch ($Command) {
    'gui' { Show-Console }
    'status' { Show-Status }
    'launch' { Invoke-Launch $Target -NoSync:$NoSync }
    'sync' { Invoke-Sync -DryRun:$DryRun }
    'undo' { Invoke-Undo }
    'install' { Invoke-Install }
    'uninstall' { Invoke-Uninstall }
  }
}
catch {
  $msg = $_.Exception.Message
  if ($Command -in @('gui', 'launch')) {
    try { Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($msg, 'Claude 多账号', 'OK', 'Error') } catch {}
  }
  Write-Host "出错：$msg" -ForegroundColor Red
  if ($Pause) { [void](Read-Host '按回车关闭') }
  exit 1
}
if ($Pause) { [void](Read-Host '按回车关闭') }
