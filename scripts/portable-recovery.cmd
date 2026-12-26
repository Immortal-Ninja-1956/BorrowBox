@echo off
setlocal
cd /d "%~dp0.." || exit /b 1
if /i not "%CD%"=="D:\PROGRAMMING\BorrowBox" exit /b 1
set "LAB=D:\BorrowBox-Phase7C"
set "TEMP=%LAB%"
set "TMP=%LAB%"
set "TSX_DISABLE_CACHE=1"
set "NODE_OPTIONS="
set "NODE_PATH="
set "BOX=%LAB%\BorrowBox-7B.bbdr"
echo Private offline console only. Never enter a passphrase in chat.
echo Use 24 to 256 printable ASCII characters. Input is hidden.
if exist "%BOX%" goto verify
node scripts\portable-backup.cjs create "%BOX%" || goto failure
:verify
echo Verify in a separate process. Enter the same passphrase again.
node scripts\portable-backup.cjs verify "%BOX%" || goto failure
echo Restore twice in the private loopback lab and remove the disposable databases?
choice /C YN /N /M "Y to rehearse, N to stop "
if errorlevel 2 goto done
if not errorlevel 1 goto done
node "%LAB%\rehearse.cjs" --local-rehearsal "%BOX%" || goto failure
echo Recovery rehearsal passed.
goto done
:failure
echo Stopped. Do not overwrite the archive. Check the instructions privately.
:done
pause
