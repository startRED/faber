; The move from the Tauri Faber (R459). Run without `/D=`, the installer goes where the Tauri one installed (its uninstall
; key's InstallLocation, written with quotes); every install removes the Tauri uninstaller and its uninstall key, so Apps
; and features shows one Faber. The data folder is never touched: settings and conversations stay where they are.
; FABER_INSTALLER_SMOKE=1 skips Tauri migration registry changes. Electron still registers the install.
!define FABER_NSIS_DIR "${__FILEDIR__}"

!macro customHeader
  ; The uninstaller build includes this header too and never uses it (warning 6001 is an error).
  !ifndef BUILD_UNINSTALLER
    Var /GLOBAL WaybackTemp
    ; Held for the installer's lifetime. Directory aliases share the canonical destination's lock.
    Var /GLOBAL FaberInstallLock
    Var /GLOBAL FaberInstallFolder
    Var /GLOBAL FaberInstallInPlace
    Var /GLOBAL FaberDestination
    ; The destination file lock replaces the default installer mutex.
    !include "${FABER_NSIS_DIR}\install-instance.nsh"
  !endif
!macroend

!ifndef BUILD_UNINSTALLER
  !include "getProcessInfo.nsh"
  Var pid
  !macro customCheckAppRunning
    !include "${FABER_NSIS_DIR}\install-existing.nsh"
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro _CHECK_APP_RUNNING
  !macroend
!endif

!macro customInit
  ReadEnvStr $R1 "FABER_INSTALLER_SMOKE"
  StrCmp $R1 "1" backup
  !insertmacro GetDParameter $R0
  StrCmp $R0 "" 0 backup
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Faber" "InstallLocation"
  StrCmp $R0 "" backup

  ; The key is only a hint a process of the same account could have rewritten: it is used when it is an absolute folder
  ; (drive letter), its quotes balance, and a Faber program is really there. Anything else installs where the installer
  ; would by default.
  StrCpy $R1 $R0 1
  StrCmp $R1 '$\"' 0 absolute
  StrCpy $R2 $R0 1 -1
  StrCmp $R2 '$\"' 0 backup
  StrCpy $R0 $R0 -1 1
  absolute:
  StrCpy $R1 $R0 1 1
  StrCmp $R1 ":" 0 backup
  IfFileExists "$R0\faber.exe" 0 backup
  StrCpy $INSTDIR $R0
  backup:
  StrCpy $FaberDestination "$INSTDIR"
  ; NSIS strips the trailing slash from its own $INSTDIR. A bare drive prefix is drive-relative to Windows.
  StrLen $7 $INSTDIR
  StrCmp $7 2 0 install_open_folder
  StrCpy $7 $INSTDIR 1 1
  StrCmp $7 ":" 0 install_open_folder
  StrCpy $FaberDestination "$INSTDIR\"
  StrCpy $INSTDIR "$FaberDestination."
  install_open_folder:
  CreateDirectory "$FaberDestination"
  ; Keep the directory and its exclusive lock open for the transaction.
  System::Call 'kernel32::CreateFileW(w "$FaberDestination", i 0x80000000, i 3, p 0, i 3, i 0x02000000, p 0) p .r3'
  StrCmp $3 -1 install_lock_failed
  StrCpy $FaberInstallFolder $3
  System::Call 'shlwapi::PathIsRootW(w "$FaberDestination") i .r7'
  StrCmp $7 0 +2
  StrCpy $FaberInstallInPlace 1
  ; Choose the same lock as Rust for junctions and drive aliases.
  System::Call 'kernel32::GetFinalPathNameByHandleW(p r3, w .r6, i ${NSIS_MAX_STRLEN}, i 0) i .r4'
  IntCmp $4 0 install_lock_failed install_lock_failed +1
  IntCmp $4 ${NSIS_MAX_STRLEN} install_lock_failed +1 install_lock_failed
  StrCpy $7 $6 8
  StrCmp $7 '\\?\UNC\' 0 install_local_path
  StrCpy $7 $6 "" 8
  StrCpy $7 "\\$7"
  Goto install_test_root
  install_local_path:
  StrCpy $7 $6 "" 4
  install_test_root:
  System::Call 'shlwapi::PathIsRootW(w r7) i .r7'
  StrCmp $7 0 0 install_file_lock
  System::Call 'kernel32::GetVolumeInformationByHandleW(p r3, p 0, i 0, p 0, p 0, *i .r8, p 0, i 0) i .r7'
  StrCmp $7 0 install_file_lock
  IntOp $8 $8 & 0x40000
  StrCmp $8 0 install_file_lock
  System::Call 'kernel32::CreateFileW(w "$6:Faber.Install.lock", i 0xC0000000, i 0, p 0, i 4, i 0x02000000, p 0) p .r3?e'
  Pop $7
  StrCmp $3 -1 0 install_guard
  StrCmp $7 1 install_file_lock
  StrCmp $7 50 install_file_lock
  StrCmp $7 87 install_file_lock
  StrCmp $7 123 install_file_lock install_lock_failed
  install_file_lock:
  StrCpy $FaberInstallInPlace 1
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\Faber.Install.lock", i 0xC0000000, i 0, p 0, i 4, i 0x00200000, p 0) p .r3'
  StrCmp $3 -1 install_lock_failed
  System::Call '*(&i4 0, &i4 0) p .r6'
  StrCmp $6 0 install_lock_failed
  System::Call 'kernel32::GetFileInformationByHandleEx(p r3, i 9, p r6, i 8) i .r7'
  System::Call '*$6(&i4 .r8, &i4 .r9)'
  System::Free $6
  StrCmp $7 0 install_lock_failed
  IntOp $8 $8 & 0x410
  StrCmp $8 0 install_guard
  install_lock_failed:
  SetErrorLevel 81
  Abort "Faber could not lock the installation folder. Check its permissions or close another installer."
  install_guard:
  StrCpy $FaberInstallLock $3
  ReadEnvStr $R3 "FABER_UPDATE_GUARD"
  StrCmp $R3 "" install_unlocked
  ; Environment values preserve drive roots and trailing backslashes without command-line escaping.
  System::Call 'kernel32::SetEnvironmentVariableW(w "FABER_UPDATE_DESTINATION", w "$FaberDestination") i .r7'
  StrCmp $7 0 install_verify_failed
  StrCpy $0 '"$R3" --faber-update-verify'
  !insertmacro FaberVerifyUpdate
  StrCmp $R5 "0" install_unlocked
  install_verify_failed:
  SetErrorLevel 81
  Abort "Faber could not verify that the update was still eligible. The update was stopped."
  install_unlocked:
  ; Any Electron file means the current faber.exe is Electron (a half-finished install keeps them too): never save it as the Tauri copy.
  ; A saved Tauri copy is never replaced: an interrupted migration can leave Electron with no marker file.
  IfFileExists "$INSTDIR\previous\faber-tauri.exe" preserve
  IfFileExists "$INSTDIR\resources\app.asar" preserve
  IfFileExists "$INSTDIR\chrome_100_percent.pak" preserve
  IfFileExists "$INSTDIR\icudtl.dat" preserve
  IfFileExists "$INSTDIR\v8_context_snapshot.bin" preserve
  IfFileExists "$INSTDIR\ffmpeg.dll" preserve
  IfFileExists "$INSTDIR\libEGL.dll" preserve
  IfFileExists "$INSTDIR\faber.exe" 0 done
  CreateDirectory "$INSTDIR\previous"
  ClearErrors
  CopyFiles /SILENT "$INSTDIR\faber.exe" "$INSTDIR\previous\faber-tauri.exe.new"
  IfErrors backup_failed
  Delete "$INSTDIR\previous\faber-tauri.exe.old"
  Rename "$INSTDIR\previous\faber-tauri.exe" "$INSTDIR\previous\faber-tauri.exe.old"
  ClearErrors
  Rename "$INSTDIR\previous\faber-tauri.exe.new" "$INSTDIR\previous\faber-tauri.exe"
  IfErrors backup_failed
  Delete "$INSTDIR\previous\faber-tauri.exe.old"
  FileOpen $R2 "$INSTDIR\previous\README.txt" w
  FileWrite $R2 "To go back, close Faber, disconnect the internet, and run faber-tauri.exe or reinstall your old version. Restore your data backup first if needed. Reconnecting may update Faber again.$\r$\n"
  FileClose $R2
  Goto done
  preserve:
  ; The old Electron uninstaller removes its installation folder during updates.
  IfFileExists "$INSTDIR\previous\faber-tauri.exe" 0 done
  ClearErrors
  GetTempFileName $WaybackTemp
  IfErrors backup_failed
  CopyFiles /SILENT "$INSTDIR\previous\faber-tauri.exe" "$WaybackTemp"
  IfErrors backup_failed
  Goto done
  backup_failed:
  Abort "Could not save the previous Faber. The installation was stopped."
  done:
!macroend

!macro customInstall
  StrCmp $WaybackTemp "" restored
  CreateDirectory "$INSTDIR\previous"
  ClearErrors
  CopyFiles /SILENT "$WaybackTemp" "$INSTDIR\previous\faber-tauri.exe"
  IfErrors restore_failed
  Delete "$WaybackTemp"
  FileOpen $R2 "$INSTDIR\previous\README.txt" w
  FileWrite $R2 "To go back, close Faber, disconnect the internet, and run faber-tauri.exe or reinstall your old version. Restore your data backup first if needed. Reconnecting may update Faber again.$\r$\n"
  FileClose $R2
  Goto restored
  restore_failed:
  Abort "Could not restore the previous Faber. Its copy is at $WaybackTemp."
  restored:
  Delete "$INSTDIR\uninstall.exe"
  Delete "$INSTDIR\faber-local.exe"
  ReadEnvStr $R0 "FABER_INSTALLER_SMOKE"
  StrCmp $R0 "1" done
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Faber"
  done:
!macroend
