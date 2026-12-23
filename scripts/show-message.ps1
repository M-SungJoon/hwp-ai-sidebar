param([switch]$YesNo)

# Text comes from HWP_DIALOG_TEXT / HWP_DIALOG_TITLE. Exit code: 10 = Yes, 11 = shown (OK or No)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms

$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
$buttons = if ($YesNo) { 'YesNo' } else { 'OK' }
$icon = if ($YesNo) { 'Question' } else { 'Error' }
$answer = [System.Windows.Forms.MessageBox]::Show($owner, $env:HWP_DIALOG_TEXT, $env:HWP_DIALOG_TITLE, $buttons, $icon)
if ($answer -eq 'Yes') { exit 10 }
exit 11
