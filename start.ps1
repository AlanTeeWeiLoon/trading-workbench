# Kept so muscle memory and old notes still work: this is now just
# `.\serve.ps1 -Dev`, which is the one launcher for everything.
#
# Why the two merged: start.ps1 used to run its OWN backend on 127.0.0.1:8000,
# which your phone cannot reach and which quietly fought with serve.ps1 over
# port 8000 and the shared moomoo history quota. There is now one backend,
# bound so both the PC and the phone reach it, with the Vite dev server as an
# extra hot-reloading VIEW of it rather than a second instance.
#
#   .\serve.ps1        # everyday (PC + phone + the installed offline app)
#   .\serve.ps1 -Dev   # the same, plus hot-reload on :5173
#
# ASCII only: PowerShell 5.1 mis-decodes em-dashes and then misreports the line.
Write-Host 'start.ps1 is now serve.ps1 -Dev; running that instead.' -ForegroundColor DarkGray
& "$PSScriptRoot\serve.ps1" -Dev @args
