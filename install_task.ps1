<#
    Registers the "Daily Grace" scheduled task on Windows.

    GitHub's cron turned out to be unusable as the primary trigger: across the
    first three days the devotional arrived at 09:32 UTC to the minute, and
    delivery ran 4, 6 and 21 hours late because scheduled runs queue behind
    whatever load GitHub is under. Task Scheduler fires on time, and follows
    local time, so it needs no edit when the clocks change.

    The job stays idempotent -- the mailbox marker means only the first run of
    the morning does any work -- so this and the GitHub workflow can both run
    without any risk of posting twice.

    Run it again any time to update the task in place.
#>

$ErrorActionPreference = "Stop"

$TaskName = "Daily Grace"
$KeepName = "Daily Grace keep awake"
$Here     = $PSScriptRoot
$Script   = Join-Path $Here "scheduled_run.py"
$KeepScript = Join-Path $Here "keep_awake.py"

# Resolve the interpreter the same way Python itself sees it -- `where python`
# hands back a Store alias stub that behaves differently when launched by the
# scheduler.
$PythonW = & python -c "import os,sys; print(os.path.join(os.path.dirname(sys.executable),'pythonw.exe'))"
if (-not (Test-Path $PythonW)) { throw "pythonw.exe not found at $PythonW" }
if (-not (Test-Path $Script))  { throw "scheduled_run.py not found at $Script" }
if (-not (Test-Path $KeepScript)) { throw "keep_awake.py not found at $KeepScript" }

# Three triggers, because the first one cannot be trusted on its own.
#
# 1. 01:30 local, every 10 minutes for 3 hours. The devotional lands at 09:32
#    UTC. In PST that window is 09:30-12:30 UTC and in PDT 08:30-11:30, so it
#    is caught within ten minutes either side of a clock change, and always
#    before 7am Eastern. This is the punctual one -- when it works.
#
# 2. On resume from sleep. Measured over four mornings, WakeToRun asked for a
#    wake and this board never gave one: a single sleep ran from 1 Nov 05:30
#    UTC to 4 Nov 07:07 UTC, straight through three windows, and every wake in
#    the event log came from a USB device. Windows was arming the timer, so the
#    gap is in firmware -- which means no amount of task configuration fixes
#    it, and the task should stop depending on it.
#
#    StartWhenAvailable does not cover this. Once the three-hour repetition has
#    expired there is no live trigger left to catch up, so a machine woken at
#    nine in the morning did nothing at all and the day fell to GitHub, which
#    ran between six and ten hours late.
#
# 3. At logon, for a machine that was off rather than asleep.
#
# Both of the extra triggers wait a minute for the network to come back, and
# cost nothing on a day already delivered: the marker check exits in seconds
# without translating or posting.
#
# That minute is not enough on its own. A run started at the instant of a wake
# died on `getaddrinfo failed` -- the resolver was not up yet. The delay had
# been skipped, because StartWhenAvailable replays a start that a brief sleep
# caused the machine to miss, and it replays it immediately. So the task also
# retries five times at two-minute intervals, which covers a cold resolver
# along with any other transient failure: a dropped connection, a translation
# timeout, Telegram being briefly unreachable. Only the first run of the day
# does real work, so a retry after a successful delivery costs seconds.
$Xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Fetches the Daily Grace devotional, translates it and posts it to Telegram. Safe to run repeatedly: a marker in the mailbox means only the first run of the morning does any work.</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>2026-11-01T01:30:00</StartBoundary>
      <Enabled>true</Enabled>
      <Repetition>
        <Interval>PT10M</Interval>
        <Duration>PT3H</Duration>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>
    </CalendarTrigger>
    <EventTrigger>
      <Enabled>true</Enabled>
      <Subscription>&lt;QueryList&gt;&lt;Query Id="0" Path="System"&gt;&lt;Select Path="System"&gt;*[System[Provider[@Name='Microsoft-Windows-Power-Troubleshooter'] and EventID=1]]&lt;/Select&gt;&lt;/Query&gt;&lt;/QueryList&gt;</Subscription>
      <Delay>PT1M</Delay>
    </EventTrigger>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>$env:USERNAME</UserId>
      <Delay>PT1M</Delay>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>$env:USERNAME</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <RestartOnFailure>
      <Interval>PT2M</Interval>
      <Count>5</Count>
    </RestartOnFailure>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>true</WakeToRun>
    <ExecutionTimeLimit>PT10M</ExecutionTimeLimit>
    <Priority>7</Priority>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>$PythonW</Command>
      <Arguments>"$Script"</Arguments>
      <WorkingDirectory>$Here</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
"@

Register-ScheduledTask -TaskName $TaskName -Xml $Xml -Force | Out-Null

# The second task exists because this board will not wake. Windows arms the
# alarm correctly and nothing happens; so does the firmware's own Resume by
# Alarm; BIOS F17 behaves exactly as F4 did. Rather than keep trying to wake a
# sleeping machine, hold it awake from the evening until the devotional has
# been delivered, then let it sleep. See keep_awake.py.
#
# Same three triggers as the job itself, for the same reason: the evening one
# only helps if the machine is awake at nine, and resume and logon re-establish
# the hold after any later use.
$KeepXml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Holds the machine awake from 21:00 until the devotional has been delivered, because this board ignores every wake alarm. Releases as soon as the job posts, so the machine sleeps for the rest of the night.</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>2026-11-05T21:00:00</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>
    </CalendarTrigger>
    <EventTrigger>
      <Enabled>true</Enabled>
      <Subscription>&lt;QueryList&gt;&lt;Query Id="0" Path="System"&gt;&lt;Select Path="System"&gt;*[System[Provider[@Name='Microsoft-Windows-Power-Troubleshooter'] and EventID=1]]&lt;/Select&gt;&lt;/Query&gt;&lt;/QueryList&gt;</Subscription>
      <Delay>PT1M</Delay>
    </EventTrigger>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>$env:USERNAME</UserId>
      <Delay>PT1M</Delay>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>$env:USERNAME</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT8H</ExecutionTimeLimit>
    <Priority>7</Priority>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>$PythonW</Command>
      <Arguments>"$KeepScript"</Arguments>
      <WorkingDirectory>$Here</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
"@

Register-ScheduledTask -TaskName $KeepName -Xml $KeepXml -Force | Out-Null

$task = Get-ScheduledTask -TaskName $TaskName
$info = $task | Get-ScheduledTaskInfo
"registered : $TaskName"
"runs       : $PythonW"
"            `"$Script`""
"next run   : $($info.NextRunTime)"
"wake to run: $($task.Settings.WakeToRun)"
"triggers   : $($task.Triggers.Count) (daily window, on resume, at logon)"
""
$keep = Get-ScheduledTask -TaskName $KeepName
"registered : $KeepName"
"runs       : `"$KeepScript`""
"next run   : $(($keep | Get-ScheduledTaskInfo).NextRunTime)"
"triggers   : $($keep.Triggers.Count) (21:00 daily, on resume, at logon)"
