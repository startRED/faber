; Each phase change is one rename. While saving, only old can have moved. While publishing,
; all the originals are safe in old, and an absent file in new has already gone out.
Var Txn
Var Slot
Var NextTxn
Var Lock
Var Phase
Var Action
Var Manifest
Var Base
Var RetryName
Var Incomplete
Var Legacy

!macro PhaseChange from to
  System::Call 'kernel32::MoveFileExW(w "$Txn\${PRODUCT}.${from}", w "$Txn\${PRODUCT}.${to}", i 8) i .r0'
  ${If} $0 = 0
    StrCpy $Blocked 1
    Return
  ${EndIf}
  StrCpy $Phase "${to}"
!macroend

!macro Walk un action manifest base
  StrCpy $Action "${action}"
  StrCpy $Manifest "$Txn\${manifest}.txt"
  StrCpy $Base "${base}"
  Call ${un}Walk
!macroend

!macro Transaction un
Function ${un}LockFolder
  ; OPEN_ALWAYS accepts a power-cut remnant. Mark for deletion only after ruling out a link.
  ${For} $2 0 20
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\.faber-install.lock", i 0x10080, i 0, p 0, i 4, i 0x00200000, p 0) p .r0 ? e'
    Pop $1
    ${If} $0 P<> -1
    ${OrIf} $1 <> 32 ; ERROR_SHARING_VIOLATION
    ${OrIf} $2 = 20
      ${Break}
    ${EndIf}
    !if "${PRODUCT}" == "FaberProbe"
      Delete "$INSTDIR\wait-for-lock"
    !endif
    Sleep 100
  ${Next}
  ${If} $0 P<> -1
    System::Alloc 52
    Pop $1
    System::Call 'kernel32::GetFileInformationByHandle(p r0, p r1) i .r2'
    ${If} $2 <> 0
      System::Call '*$1(i .r2)'
      IntOp $2 $2 & 0x410
      ${If} $2 = 0
        System::Call 'kernel32::SetFileInformationByHandle(p r0, i 4, *i 1, i 1) i .r2'
        ${If} $2 <> 0
          StrCpy $Lock $0
        ${EndIf}
      ${EndIf}
    ${EndIf}
    System::Free $1
    ${If} $Lock == ""
      System::Call 'kernel32::CloseHandle(p r0)'
    ${EndIf}
  ${EndIf}
  ${If} $Lock == ""
    MessageBox MB_ICONSTOP "$(alreadyInstalling)" /SD IDOK
    SetErrorLevel ${EXIT_BUSY}
    Abort
  ${EndIf}
  SetOutPath $TEMP
  !if "${un}" == ""
    ; Windows can delete the value that launched us after we exit.
    ReadRegStr $0 HKCU "${ONCEKEY}" "${ONCE}"
    StrCpy $RetryName "${ONCE}"
    ${If} $0 != ""
      StrCpy $RetryName "${ONCE}-2"
    ${EndIf}
    ClearErrors
  !endif
  StrCpy $Slot 0
  ${Do}
    StrCpy $Txn "$INSTDIR\.faber-transaction"
    ${If} $Slot > 0
      StrCpy $Txn "$Txn-$Slot"
    ${EndIf}
    StrCpy $New "$Txn\new"
    StrCpy $Old "$Txn\old"
    ${IfNot} ${FileExists} "$Txn"
      ${Break}
    ${EndIf}
    IntOp $0 $Slot + 1
    StrCpy $NextTxn "$INSTDIR\.faber-transaction-$0"
    Call ${un}Recover
    ${If} $Blocked = 1
      !if "${un}" == ""
        ${If} $Incomplete = 1
        ${AndIf} $Phase != ""
        ${AndIf} ${FileExists} "$Txn\after.txt"
          Call ScheduleRetry
        ${EndIf}
      !endif
      SetErrorLevel ${EXIT_RUNNING}
      Abort
    ${EndIf}
    ${If} ${FileExists} "$Txn\${PRODUCT}.preparing"
      IntOp $Slot $Slot + 1
    ${ElseIf} ${FileExists} "$Txn"
      SetErrorLevel ${EXIT_RUNNING}
      Abort
    ${ElseIf} $Slot > 0
      IntOp $Slot $Slot - 1
    ${Else}
      ${Break}
    ${EndIf}
  ${Loop}
FunctionEnd

Function ${un}Prepare
  System::Call 'kernel32::CreateDirectoryW(w "$Txn", p 0) i .r0'
  ${If} $0 = 0
    Abort
  ${EndIf}
  ClearErrors
  CreateDirectory "$Txn\${PRODUCT}.preparing"
  ${If} ${Errors}
    RMDir "$Txn"
    Abort
  ${EndIf}
  StrCpy $Phase "preparing"
  CreateDirectory "$Old"
  CreateDirectory "$New"
  ${If} ${Errors}
    Abort
  ${EndIf}
FunctionEnd

; A partial line must never be interpreted as another file. The package writes ASCII with CRLF.
Function ${un}NextFile
  ClearErrors
  FileRead $R0 $R1
  ${If} ${Errors}
    StrCpy $R1 ""
    Return
  ${EndIf}
  StrCpy $0 $R1 2 -2
  StrCpy $R1 $R1 -2
  StrCpy $1 $R1 1
  ${If} $0 != "$\r$\n"
  ${OrIf} $1 == ""
  ${OrIf} $1 == "\"
  ${OrIf} $1 == "."
    Goto invalid
  ${EndIf}
  StrCpy $1 0
  ${Do}
    StrCpy $0 $R1 1 $1
    ${If} $0 == ""
      Return
    ${EndIf}
    ${If} $0 == ":"
    ${OrIf} $0 == "/"
    ${OrIf} $0 == "*"
    ${OrIf} $0 == "?"
      Goto invalid
    ${EndIf}
    StrCpy $0 $R1 2 $1
    ${If} $0 == ".."
    ${OrIf} $0 == "\."
    ${OrIf} $0 == "\\"
      Goto invalid
    ${EndIf}
    IntOp $1 $1 + 1
  ${Loop}
  invalid:
  StrCpy $Blocked 1
  StrCpy $R1 ""
FunctionEnd

; Check each component before moving or deleting through it. Only a missing path is a repair.
Function ${un}CheckPath
  StrCpy $2 "$Base\$R1"
  StrCpy $3 0x410
  ${Do}
    System::Call 'kernel32::GetFileAttributesW(w r2) i .r0 ? e'
    Pop $1
    ${If} $0 = -1
      ${If} $1 <> 2
      ${AndIf} $1 <> 3
        Goto refused
      ${EndIf}
    ${Else}
      IntOp $0 $0 & $3
      ${If} $0 <> 0
        Goto refused
      ${EndIf}
    ${EndIf}
    ${If} $2 == $Base
      Return
    ${EndIf}
    StrCpy $3 0x400
    ${GetParent} "$2" $2
    ${If} $2 == ""
      Goto refused
    ${EndIf}
  ${Loop}
  refused:
  StrCpy $Blocked 1
FunctionEnd

Function ${un}Move
  ${GetParent} "$R4" $0
  ClearErrors
  CreateDirectory "$0"
  ${If} ${Errors}
    StrCpy $Blocked 1
    Return
  ${EndIf}
  ${For} $1 1 50
    System::Call 'kernel32::MoveFileExW(w "$R3", w "$R4", i 8) i .r0'
    ${If} $0 <> 0
      Return
    ${EndIf}
    ${If} $1 = 25
      !insertmacro CloseProgram "${un}" "$INSTDIR\faber.exe" 0
      Pop $0
    ${EndIf}
    Sleep 200
  ${Next}
  Call ${un}FileHeld
FunctionEnd

Function ${un}FileHeld
  StrCpy $Held $R3
  Push $Held
  Call ${un}HolderOf
  Pop $Holder
  StrCpy $Blocked 1
FunctionEnd

Function ${un}Flush
  ${For} $1 1 10
    System::Call 'kernel32::CreateFileW(w "$R3", i 0x40000000, i 7, p 0, i 3, i 0x00200000, p 0) p .r0'
    ${If} $0 P<> -1
      System::Call 'kernel32::FlushFileBuffers(p r0) i .r2'
      System::Call 'kernel32::CloseHandle(p r0)'
      !if "${PRODUCT}" == "FaberProbe"
        ${If} ${FileExists} "$INSTDIR\fail-flush"
          StrCpy $2 0
        ${EndIf}
      !endif
      ${If} $2 = 0
        StrCpy $Blocked 1
      ${EndIf}
      Return
    ${EndIf}
    Sleep 100
  ${Next}
  Call ${un}FileHeld
FunctionEnd

Function ${un}OneFile
  Call ${un}CheckPath
  ${If} $Blocked = 1
    Return
  ${EndIf}
  StrCpy $R3 "$Base\$R1"
  StrCpy $R4 "$INSTDIR\$R1"
  ${If} $Action == "inspect"
    Return
  ${EndIf}
  ${If} $Action == "verify"
    ${IfNot} ${FileExists} "$R3"
      StrCpy $Blocked 1
    ${EndIf}
    Return
  ${EndIf}
  ${If} $Action == "clean"
    StrCpy $4 0
    ${If} $Base == $Old
    ${AndIf} ${FileExists} "$R3"
      StrCpy $4 1
    ${EndIf}
    ClearErrors
    Delete "$R3"
    ${If} ${FileExists} "$R3"
      StrCpy $Blocked 1
      Return
    ${EndIf}
    ${Do}
      ${GetParent} "$R3" $R3
      ${If} $R3 == $Base
      ${OrIf} $R3 == ""
        Return
      ${EndIf}
      RMDir "$R3"
      ${If} $4 = 1
        ${GetParent} "$R4" $R4
        RMDir "$R4"
      ${EndIf}
    ${Loop}
  ${EndIf}
  ${If} $Action == "aside"
    ${If} ${FileExists} "$R3"
      Call ${un}MoveAside
    ${EndIf}
    Return
  ${EndIf}
  ${If} $Action == "save"
  ${OrIf} $Action == "withdraw"
    ${If} ${FileExists} "$R3"
      Return
    ${EndIf}
    StrCpy $R3 "$INSTDIR\$R1"
    StrCpy $R4 "$Base\$R1"
  ${EndIf}
  ${If} $Action == "check"
    Call ${un}Flush
    ${If} $Blocked = 1
      Return
    ${EndIf}
  ${EndIf}
  ${If} $Action != "publish"
  ${AndIfNot} ${FileExists} "$R3"
    Return
  ${EndIf}
  StrCpy $5 $Base
  StrCpy $Base $INSTDIR
  Call ${un}CheckPath
  StrCpy $Base $5
  ${If} $Blocked = 1
    Return
  ${EndIf}
  ${If} $Action == "check"
    ${If} ${FileExists} "$R4"
      StrCpy $4 1
      ${IfNot} ${FileExists} "$Txn\empty"
        ClearErrors
        FileOpen $2 "$Txn\before.txt" r
        ${If} ${Errors}
          StrCpy $Blocked 1
          Return
        ${EndIf}
        ${Do}
          FileRead $2 $3
          ${If} ${Errors}
            ${Break}
          ${EndIf}
          ${If} $3 == "$R1$\r$\n"
            StrCpy $4 0
            ${Break}
          ${EndIf}
        ${Loop}
        FileClose $2
      ${EndIf}
      ${If} $4 = 1 ; not ours: TakeAside
        ClearErrors
        FileOpen $2 "$Txn\aside.txt" a
        FileSeek $2 0 END
        FileWrite $2 "$R1$\r$\n"
        ${If} ${Errors}
          StrCpy $Blocked 1
        ${EndIf}
        FileClose $2
      ${EndIf}
    ${EndIf}
    Return
  ${EndIf}
  Call ${un}Move
FunctionEnd

; A file that was in the folder under a name of the new Faber goes from $Old to the first `set-aside` with room for it.
Function ${un}MoveAside
  StrCpy $4 $R1
  ${For} $5 1 99
    StrCpy $R1 "set-aside\$4"
    ${If} $5 > 1
      StrCpy $R1 "set-aside-$5\$4"
    ${EndIf}
    StrCpy $R4 "$INSTDIR\$R1"
    ${If} ${FileExists} "$R4"
      ${Continue}
    ${EndIf}
    StrCpy $Base $INSTDIR
    Call ${un}CheckPath
    StrCpy $Base $Old
    ${If} $Blocked = 1 ; a link in its place
      StrCpy $Blocked ""
      ${Continue}
    ${EndIf}
    ${GetParent} "$R4" $0
    ClearErrors
    CreateDirectory "$0"
    ${IfNot} ${Errors}
      Call ${un}Move
      Return
    ${EndIf}
  ${Next}
  StrCpy $Blocked 1
FunctionEnd

Function ${un}Walk
  ClearErrors
  FileOpen $R0 "$Manifest" r
  ${If} ${Errors}
    StrCpy $Blocked 1
    Return
  ${EndIf}
  ; The starter must leave first and return last. Neither entry point may launch a partial tree.
  StrCpy $6 0
  ${If} $Action == "save"
  ${OrIf} $Action == "withdraw"
    StrCpy $6 1
    StrCpy $R1 "${COMMAND}"
    Call ${un}OneFile
    ${If} $Blocked <> 1
      StrCpy $R1 "faber.exe"
      Call ${un}OneFile
    ${EndIf}
  ${EndIf}
  StrCpy $7 ""
  ${DoWhile} $Blocked <> 1
    Call ${un}NextFile
    ${If} $R1 == ""
      ${If} $7 != "${COMMAND}"
      ${AndIf} $Action != "aside"
        StrCpy $Blocked 1
      ${EndIf}
      ${Break}
    ${EndIf}
    ${If} $R1 == "${COMMAND}"
    ${AndIf} $7 != "faber.exe"
    ${AndIf} $Action != "aside"
      StrCpy $Blocked 1
      ${Break}
    ${EndIf}
    StrCpy $7 $R1
    ${If} $6 = 1
      ${If} $R1 == "${COMMAND}"
      ${OrIf} $R1 == "faber.exe"
        ${Continue}
      ${EndIf}
    ${EndIf}
    Call ${un}OneFile
    !if "${un}" == ""
      !ifdef FAST
        ${If} $Action == "publish"
        ${AndIf} $R1 == "resources\app.asar"
          ReadEnvStr $0 "FABER_PROBE_CUT"
          ${If} $0 == "1"
            Sleep 2500
          ${EndIf}
        ${EndIf}
      !endif
      !ifdef DIE_ONCE
        ${If} $Action == "publish"
        ${AndIf} ${FileExists} "$INSTDIR\die-once"
          IntOp $R5 $R5 + 1
          ${If} $R5 = 10
            Delete "$INSTDIR\die-once"
            System::Call 'kernel32::TerminateProcess(p -1, i 9)'
          ${EndIf}
        ${EndIf}
      !endif
    !endif
  ${Loop}
  FileClose $R0
FunctionEnd

Function ${un}FlushMetadata
  ${IfNot} ${FileExists} "$Txn\empty"
    StrCpy $R3 "$Txn\before.txt"
    Call ${un}Flush
    ${If} $Blocked = 1
      Return
    ${EndIf}
  ${EndIf}
  !if "${un}" == ""
    StrCpy $R3 "$Txn\after.txt"
    Call Flush
    ${If} $Blocked = 1
      Return
    ${EndIf}
    StrCpy $R3 "$Txn\package.ini"
    Call Flush
    ${If} $Blocked <> 1
    ${AndIf} ${FileExists} "$Txn\aside.txt"
      StrCpy $R3 "$Txn\aside.txt"
      Call Flush
    ${EndIf}
  !endif
FunctionEnd

!if "${un}" == ""
; `check` listed the files that were already here, not Faber's, under names of the new Faber. In the old list they move out
; and come back with the old files; Finish keeps them in `set-aside`. The two programs always end that list.
Function TakeAside
  ${IfNot} ${FileExists} "$Txn\aside.txt"
    Return
  ${EndIf}
  ClearErrors
  FileOpen $3 "$Txn\before.next" w
  FileOpen $2 "$Txn\aside.txt" r
  ${If} ${Errors}
    StrCpy $Blocked 1
    Return
  ${EndIf}
  ${Do}
    FileRead $2 $1
    ${If} ${Errors}
      ${Break}
    ${EndIf}
    ${If} $1 != "faber.exe$\r$\n"
    ${AndIf} $1 != "${COMMAND}$\r$\n"
      FileWrite $3 $1
      ${If} ${Errors}
        StrCpy $Blocked 1
      ${EndIf}
    ${EndIf}
  ${Loop}
  FileClose $2
  ClearErrors
  ${If} ${FileExists} "$Txn\empty"
    FileWrite $3 "faber.exe$\r$\n${COMMAND}$\r$\n"
    ${If} ${Errors}
      StrCpy $Blocked 1
    ${EndIf}
  ${Else}
    FileOpen $2 "$Txn\before.txt" r
    ${If} ${Errors}
      StrCpy $Blocked 1
    ${Else}
      ${Do}
        FileRead $2 $1
        ${If} ${Errors}
          ${Break}
        ${EndIf}
        FileWrite $3 $1
        ${If} ${Errors}
          StrCpy $Blocked 1
        ${EndIf}
      ${Loop}
      FileClose $2
    ${EndIf}
  ${EndIf}
  FileClose $3
  ${If} $Blocked = 1
    Return
  ${EndIf}
  ClearErrors
  Delete "$Txn\before.txt"
  Rename "$Txn\before.next" "$Txn\before.txt"
  ${If} ${FileExists} "$Txn\empty"
    RMDir "$Txn\empty"
  ${EndIf}
  ${If} ${Errors}
    StrCpy $Blocked 1
    Return
  ${EndIf}
  Call FlushMetadata
FunctionEnd
!endif

Function ${un}Save
  !if "${un}" == "un."
    Call un.FlushMetadata
    ${If} $Blocked = 1
      Return
    ${EndIf}
  !endif
  ${IfNot} ${FileExists} "$Txn\empty"
    !insertmacro Walk "${un}" inspect before "$INSTDIR"
    ${If} $Blocked = 1
      Return
    ${EndIf}
  ${EndIf}
  !insertmacro PhaseChange preparing saving
  StrCpy $Incomplete 1
  ${IfNot} ${FileExists} "$Txn\empty"
    !insertmacro Walk "${un}" save before "$Old"
  ${EndIf}
FunctionEnd

; Leave the phase and both lists intact if even one file cannot move back.
Function ${un}Rollback
  StrCpy $Blocked ""
  ${If} $Phase == "publishing"
    !insertmacro Walk "${un}" withdraw after "$New"
    ${If} $Blocked = 1
      Return
    ${EndIf}
    !insertmacro PhaseChange publishing saving
  ${EndIf}
  ${If} $Phase == "saving"
    ${IfNot} ${FileExists} "$Txn\empty"
      !insertmacro Walk "${un}" restore before "$Old"
      ${If} $Blocked = 1
        Return
      ${EndIf}
    ${EndIf}
    !insertmacro PhaseChange saving preparing
  ${EndIf}
  Call ${un}ClearRetry
  Call ${un}Clean
FunctionEnd

Function ${un}ClearRetry
  DeleteRegValue HKCU "${ONCEKEY}" "${ONCE}"
  DeleteRegValue HKCU "${ONCEKEY}" "${ONCE}-2"
  StrCpy $Incomplete ""
  ClearErrors
FunctionEnd

Function ${un}Clean
  StrCpy $Blocked ""
  ${If} ${FileExists} "$Txn\after.txt"
    !insertmacro Walk "${un}" clean after "$New"
  ${EndIf}
  ${If} $Blocked <> 1
  ${AndIf} ${FileExists} "$Txn\before.txt"
    !insertmacro Walk "${un}" clean before "$Old"
  ${EndIf}
  RMDir "$New"
  RMDir "$Old"
  ${IfNot} ${FileExists} "$Old"
  ${AndIfNot} ${FileExists} "$New"
    Delete "$Txn\before.next"
    Delete "$Txn\aside.txt"
    Delete "$Txn\before.txt"
    Delete "$Txn\after.txt"
    RMDir "$Txn\empty"
    Delete "$Txn\package.ini"
    ${IfNot} ${FileExists} "$Txn\before.txt"
    ${AndIfNot} ${FileExists} "$Txn\after.txt"
    ${AndIfNot} ${FileExists} "$Txn\empty"
    ${AndIfNot} ${FileExists} "$Txn\package.ini"
      RMDir "$Txn\${PRODUCT}.preparing"
      RMDir "$Txn"
    ${EndIf}
  ${EndIf}
  StrCpy $Phase ""
  StrCpy $Blocked ""
  ClearErrors
FunctionEnd

; Registration can be replayed, even by an installer of a different version.
Function ${un}Finish
  ${If} $Phase == "installed"
    ClearErrors
    ReadINIStr $0 "$Txn\package.ini" "install" "version"
    ReadINIStr $1 "$Txn\package.ini" "install" "size"
    ReadINIStr $2 "$Txn\package.ini" "install" "legacy"
    ${If} ${Errors}
      StrCpy $Blocked 1
      Return
    ${EndIf}
    WriteRegStr HKCU "${PLACEKEY}" "" $INSTDIR
    WriteRegStr HKCU "${UNINSTKEY}" "MainBinaryName" "faber.exe"
    WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${PRODUCT}"
    WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" '"$INSTDIR\faber.exe"'
    WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "$0"
    WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "${MANUFACTURER}"
    WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" '"$INSTDIR"'
    WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
    WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
    WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
    WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize" $1
    ${If} ${Errors}
      StrCpy $Blocked 1
      Return
    ${EndIf}
    !if "${PRODUCT}" == "Faber"
      ${If} $2 = 1
        DeleteRegKey HKCU "${ONEUNINSTALL}"
        DeleteRegKey HKCU "Software\${ONEKEY}"
      ${EndIf}
    !endif
    ${If} ${FileExists} "$Txn\aside.txt"
      !insertmacro Walk "${un}" aside aside "$Old"
      ${If} $Blocked = 1
        Return
      ${EndIf}
    ${EndIf}
    !insertmacro PhaseChange installed preparing
  ${Else}
    DeleteRegKey HKCU "${UNINSTKEY}"
    !insertmacro PhaseChange removed preparing
  ${EndIf}
  Call ${un}ClearRetry
  Call ${un}Clean
FunctionEnd

Function ${un}Recover
  StrCpy $Blocked ""
  StrCpy $Incomplete 1
  System::Call 'kernel32::GetFileAttributesW(w "$Txn") i .r0'
  IntOp $0 $0 & 0x410
  ${If} $0 <> 0x10
    StrCpy $Blocked 1
    Return
  ${EndIf}
  ${If} ${FileExists} "$Txn\${PRODUCT}.installed"
    StrCpy $Phase "installed"
    Call ${un}Finish
    Return
  ${ElseIf} ${FileExists} "$Txn\${PRODUCT}.removed"
    StrCpy $Phase "removed"
    Call ${un}Finish
    Return
  ${ElseIf} ${FileExists} "$Txn\${PRODUCT}.publishing"
    StrCpy $Phase "publishing"
  ${ElseIf} ${FileExists} "$Txn\${PRODUCT}.saving"
    StrCpy $Phase "saving"
  ${ElseIf} ${FileExists} "$Txn\${PRODUCT}.preparing"
    ; A held child can prevent even a directory rename. Keep slots contiguous until the last one is clean.
    ${If} ${FileExists} "$NextTxn"
      StrCpy $Incomplete ""
      Return
    ${EndIf}
    StrCpy $Phase "preparing"
  ${Else}
    ; An installer that does not know these two leaves them behind.
    Delete "$Txn\before.next"
    Delete "$Txn\aside.txt"
    ClearErrors
    RMDir "$Txn"
    ${If} ${Errors}
      StrCpy $Blocked 1
      Return
    ${EndIf}
    StrCpy $Incomplete ""
    Return
  ${EndIf}
  Call ${un}Rollback
FunctionEnd
!macroend

!insertmacro Transaction ""
!insertmacro Transaction "un."
