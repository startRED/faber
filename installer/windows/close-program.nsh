; Ends what runs a program. Windows' Restart Manager names every process that has the file open, and ends them all when asked:
; a backup, an editor or an antivirus that only reads it too, with whatever the person had in there. So of those only the ones
; whose own program is this file are handed back to it to be ended. It asks each to close first, and finds Electron's helpers too.
!macro CloseProgramFunction un
; Takes the program's path, and 1 to ask the person before, which a silent run never does; answers 1 when nothing runs it any more.
Function ${un}CloseProgram
  Exch $1 ; ask
  Exch
  Exch $0 ; the program
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  Push $8
  Push $9
  Push $R0
  Push $R1
  ${If} ${Silent}
    StrCpy $1 0
  ${EndIf}

  ; Its real path, as Windows names a process's program: no link, no short name.
  System::Call 'kernel32::CreateFileW(w r0, i 0, i 7, p 0, i 3, i 0, p 0) p .r2'
  ${If} $2 P= -1
    StrCpy $R1 1
    Goto done
  ${EndIf}
  System::Call 'kernel32::GetFinalPathNameByHandleW(p r2, w .r0, i ${NSIS_MAX_STRLEN}, i 0)'
  System::Call 'kernel32::CloseHandle(p r2)'
  StrCpy $2 $0 8
  ${If} $2 == "\\?\UNC\"
    StrCpy $0 $0 "" 7
    StrCpy $0 "\$0"
  ${Else}
    StrCpy $0 $0 "" 4
  ${EndIf}

  StrCpy $R1 0
  ; A window that closes can leave a helper behind for a moment: it is looked for again.
  ${For} $R0 1 5
    StrCpy $9 0 ; how many run it
    System::Call 'rstrtmgr::RmStartSession(*i .r2, i 0, w .r3) i .r4'
    ${If} $4 <> 0 ; nobody can say: the files themselves will
      StrCpy $R1 1
      ${Break}
    ${EndIf}
    System::Call 'rstrtmgr::RmRegisterResources(i r2, i 1, *w r0, i 0, p 0, i 0, p 0) i .r4'
    ; RM_PROCESS_INFO has 668 bytes and begins with RM_UNIQUE_PROCESS, 12 bytes: the number and when it began.
    System::Alloc 171008
    Pop $5
    System::Alloc 3072
    Pop $6
    System::Call 'rstrtmgr::RmGetList(i r2, *i .r3, *i 256 r7, p r5, *i .r8) i .r4'
    System::Call 'rstrtmgr::RmEndSession(i r2)'
    ${If} $4 = 0
      IntOp $7 $7 - 1
      ${For} $8 0 $7
        IntOp $3 $8 * 668
        IntPtrOp $3 $5 + $3
        System::Call '*$3(i .r2)'
        System::Call 'kernel32::OpenProcess(i 0x1000, i 0, i r2) p .r2'
        ${If} $2 P<> 0
          StrCpy $4 ""
          System::Call 'kernel32::QueryFullProcessImageNameW(p r2, i 0, w .r4, *i ${NSIS_MAX_STRLEN})'
          System::Call 'kernel32::CloseHandle(p r2)'
          ${If} $4 == $0
            IntOp $2 $9 * 12
            IntPtrOp $2 $6 + $2
            System::Call 'kernel32::RtlMoveMemory(p r2, p r3, p 12)'
            IntOp $9 $9 + 1
          ${EndIf}
        ${EndIf}
      ${Next}
    ${EndIf}
    ${If} $9 = 0
      StrCpy $R1 1
    ${Else}
      StrCpy $4 0
      ${If} $1 = 1
        MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(closeFaber)" IDOK +2
          StrCpy $4 1
        StrCpy $1 0
      ${EndIf}
      ${If} $4 = 0
        System::Call 'rstrtmgr::RmStartSession(*i .r2, i 0, w .r3) i .r4'
        ${If} $4 = 0
          System::Call 'rstrtmgr::RmRegisterResources(i r2, i 0, p 0, i r9, p r6, i 0, p 0) i .r4'
          ${If} $4 = 0
            System::Call 'rstrtmgr::RmShutdown(i r2, i 1, p 0) i .r4'
          ${EndIf}
          System::Call 'rstrtmgr::RmEndSession(i r2)'
        ${EndIf}
      ${EndIf}
    ${EndIf}
    System::Free $5
    System::Free $6
    ${If} $4 <> 0
    ${OrIf} $R1 = 1
      ${Break}
    ${EndIf}
    Sleep 100
  ${Next}

  done:
  StrCpy $0 $R1
  Pop $R1
  Pop $R0
  Pop $9
  Pop $8
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Exch
  Pop $1
  Exch $0
FunctionEnd

; Takes a file's path; answers the name of a program that has it open, as Windows shows it, or nothing when it cannot tell.
Function ${un}HolderOf
  Exch $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  StrCpy $5 ""
  System::Call 'rstrtmgr::RmStartSession(*i .r1, i 0, w .r2) i .r3'
  ${If} $3 = 0
    System::Call 'rstrtmgr::RmRegisterResources(i r1, i 1, *w r0, i 0, p 0, i 0, p 0) i .r3'
    System::Alloc 171008
    Pop $4
    System::Call 'rstrtmgr::RmGetList(i r1, *i .r6, *i 256 r2, p r4, *i .r7) i .r3'
    ${If} $3 = 0
    ${AndIf} $2 > 0
      System::Call '*$4(&i12, &w256 .r5)'
    ${EndIf}
    System::Free $4
    System::Call 'rstrtmgr::RmEndSession(i r1)'
  ${EndIf}
  StrCpy $0 $5
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Exch $0
FunctionEnd
!macroend

; Pushes what the function answers.
!macro CloseProgram un program ask
  Push "${program}"
  Push ${ask}
  Call ${un}CloseProgram
!macroend
