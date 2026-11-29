!define /ifndef SYSTYPE_PTR p

!ifmacrodef ALLOW_ONLY_ONE_INSTALLER_INSTANCE
  !macroundef ALLOW_ONLY_ONE_INSTALLER_INSTANCE
  !macro ALLOW_ONLY_ONE_INSTALLER_INSTANCE
  !macroend
!endif

; The bundled Unicode x86 NSIS uses 68-byte STARTUPINFOW and 16-byte PROCESS_INFORMATION.
; Start the verified path directly and enforce a wall-clock deadline regardless of its output.
!macro FaberVerifyUpdate
  StrCpy $R5 81
  System::Call 'kernel32::GlobalAlloc(i 0x40, i 68) p .r8'
  System::Call 'kernel32::GlobalAlloc(i 0x40, i 16) p .r9'
  StrCmp $8 0 faber_verify_free
  StrCmp $9 0 faber_verify_free
  System::Call '*$8(i 68)'
  System::Call 'kernel32::CreateProcessW(w "$R3", w r0, p 0, p 0, i 0, i 0x08000000, p 0, p 0, p r8, p r9) i .r7'
  StrCmp $7 0 faber_verify_free
  System::Call '*$9(p .r0, p .r1, i, i)'
  System::Call 'kernel32::CloseHandle(p r1)'
  System::Call 'kernel32::WaitForSingleObject(p r0, i 15000) i .r2'
  StrCmp $2 0 faber_verify_exited
  System::Call 'kernel32::TerminateProcess(p r0, i 81)'
  Goto faber_verify_close
  faber_verify_exited:
  System::Call 'kernel32::GetExitCodeProcess(p r0, *i .r2) i .r7'
  StrCmp $7 0 faber_verify_close
  StrCpy $R5 $2
  faber_verify_close:
  System::Call 'kernel32::CloseHandle(p r0)'
  faber_verify_free:
  System::Call 'kernel32::GlobalFree(p r8)'
  System::Call 'kernel32::GlobalFree(p r9)'
!macroend
