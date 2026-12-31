; The Windows installer of the Electron Faber, built by scripts/dist.mjs.
;
; It keeps every place Faber 2.0's installer (Tauri's) used, so it replaces 2.0 in its own folder and 2.0 can replace it:
; per user, `Software\github\Faber` for the folder, `...\Uninstall\Faber`, `faber.exe`, `uninstall.exe`, `bin\faber.exe`,
; the shortcuts and their app id. 2.0's updater runs it as `/S /UPDATE /D=<folder>` once 2.0 has ended, reads the exit code
; (0 is done) and opens `<folder>\faber.exe` itself.
;
; The new files are written beside the old ones first and then renamed into place, `faber.exe` last. A full disk, a refused
; file or a cancel leaves the old Faber exactly as it was, and a command line still running from `bin\faber.exe` stops
; nothing: Windows lets a running program be renamed. Files Faber did not install stay; one with the name of a new file moves
; to `set-aside` in the same folder.
;
; This Faber's own updater adds `/AFTER=window|tray /PID=<its process> /STATE="<data folder>"`: the installer then waits for it to end,
; writes `update-failed` and `update.log` as 2.0 did, and opens Faber again after a complete install or rollback.
Unicode true
ManifestDPIAware true
ManifestDPIAwareness PerMonitorV2
!ifdef FAST | ZLIB ; the proof builds several, and every landing a preview: larger, in seconds
  SetCompressor zlib
!else
  SetCompressor /SOLID lzma
  SetCompressorDictSize 64
!endif
RequestExecutionLevel user

!include MUI2.nsh
!include FileFunc.nsh
!include LogicLib.nsh
!include x64.nsh
!include "Win\COM.nsh"
!include "Win\Propkey.nsh"

!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${PRODUCT}"
!define PLACEKEY "Software\${MANUFACTURER}\${PRODUCT}"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"
; The Electron 1.0 installer (electron-builder) registered itself under this name.
!define ONEKEY "27536615-8ccf-50e9-9bb7-91b15cd04c36"
!define ONEUNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ONEKEY}"
!define LIST "resources\installed-files.txt"
!define COMMAND "bin\faber.exe"
; Windows runs what it finds here once, at the next sign-in; `!` keeps it until that ended.
!define ONCEKEY "Software\Microsoft\Windows\CurrentVersion\RunOnce"
!define ONCE "!${PRODUCT}-install"
; Exit codes. NSIS itself ends with 1 for a cancel and 2 for an abort.
!define EXIT_FOLDER 81
!define EXIT_RUNNING 82
!define EXIT_BUSY 83

Name "${PRODUCT}"
OutFile "${OUTFILE}"
InstallDir "placeholder\${PRODUCT}"
BrandingText " "
ShowInstDetails nevershow
ShowUninstDetails nevershow
VIProductVersion "${VERSION4}"
VIAddVersionKey "ProductName" "${PRODUCT}"
VIAddVersionKey "FileDescription" "${PRODUCT}"
VIAddVersionKey "LegalCopyright" ""
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

Var Update      ; 1: an updater runs this, so shortcuts stay as the person left them
Var NoShortcuts
Var After       ; window or tray: Faber's own updater asked to be opened again
Var Pid         ; the process of the Faber that asked
Var State       ; its data folder
Var Reason      ; for `update-failed`
Var New         ; the new files, whole, before they are in place
Var Old         ; what they replaced, until the end
Var Swapping    ; 1 from the first rename to the last
Var Began
!ifndef EDITION
  Var DataBox
!endif
Var DeleteData
Var Blocked     ; 1 when the last move did not work. Not NSIS's error flag: `${Errors}` clears it as it asks
Var Held        ; the file that somebody else would not let go
Var Holder      ; and that program's name, when Windows can tell

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "installer-side.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "installer-header.bmp"
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!ifndef EDITION
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckFolder
  !insertmacro MUI_PAGE_DIRECTORY
!endif
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\faber.exe"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(desktopShortcut)"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopShortcut
!insertmacro MUI_PAGE_FINISH
!ifdef EDITION ; the test edition's data always goes with it
  !define MUI_UNCONFIRMPAGE_TEXT_TOP "$(editionGoes)"
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE un.AskWork
!else
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.ShowDataBox
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE un.ReadDataBox
!endif
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "PortugueseBR"
!insertmacro MUI_LANGUAGE "Spanish"
!insertmacro MUI_LANGUAGE "French"
!insertmacro MUI_LANGUAGE "German"
!include /CHARSET=UTF8 "words.nsh"
!include "remove-tree.nsh"
!include "close-program.nsh"
!insertmacro CloseProgramFunction ""
!insertmacro CloseProgramFunction "un."
!include "transaction.nsh"

; ---------------------------------------------------------------- shared by the installer and the uninstaller

; Compares the target of a shortcut with a program: pushes 1 when it is that one.
!macro ShortcutIs link program
  Push $0
  Push $1
  Push $2
  Push $3
  StrCpy $3 0
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
    ${If} $1 P<> 0
      ${IPersistFile::Load} $1 '("${link}", ${STGM_READ})'
      ${IShellLink::GetPath} $0 '(.r2, ${NSIS_MAX_STRLEN}, 0, 0)'
      ${If} $2 == "${program}"
        StrCpy $3 1
      ${EndIf}
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  StrCpy $0 $3
  Pop $3
  Pop $2
  Pop $1
  Exch $0
!macroend

; Says who has a file of Faber open, once nothing is half done.
!macro TellHeld
  ${If} $Held != ""
    ${If} $Holder != ""
      MessageBox MB_ICONEXCLAMATION "$(heldBy)" /SD IDOK
    ${Else}
      MessageBox MB_ICONEXCLAMATION "$(held)" /SD IDOK
    ${EndIf}
  ${EndIf}
!macroend

; ---------------------------------------------------------------- installer

!insertmacro GetParameters
!insertmacro GetOptions

Function .onInit
  SetShellVarContext current
  SetRegView 64
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/UPDATE" $0
  ${IfNot} ${Errors}
    StrCpy $Update 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/NS" $0
  ${IfNot} ${Errors}
    StrCpy $NoShortcuts 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/AFTER=" $After
  ${GetOptions} $R0 "/PID=" $Pid
  ${GetOptions} $R0 "/STATE=" $State
  ClearErrors

  !ifdef EDITION ; one folder, never asked: any other could be the installed Faber's, and this would replace it
    StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCT}"
  !endif
  ${If} $INSTDIR == "placeholder\${PRODUCT}"
    StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCT}"
    Call FindLegacy
    ${If} $Legacy != ""
      StrCpy $INSTDIR $Legacy
    ${Else}
      ReadRegStr $0 HKCU "${PLACEKEY}" ""
      ${If} $0 != ""
        StrCpy $INSTDIR $0
      ${EndIf}
    ${EndIf}
  ${EndIf}
FunctionEnd

; Pushes 1 when Faber may live in $INSTDIR: not a drive itself, and not where the person's conversations are.
Function FolderFits
  Push $0
  Push $1
  Push $2
  StrCpy $2 1
  System::Call 'shlwapi::PathIsRootW(w "$INSTDIR\") i .r0'
  ${If} $0 <> 0
    StrCpy $2 0
  ${EndIf}
  Call FindLegacy
  ${If} $Legacy != ""
    GetFullPathName $0 "$INSTDIR"
    ${If} $0 != $Legacy
      StrCpy $2 0
    ${EndIf}
  ${EndIf}
  StrLen $0 "$APPDATA\Faber"
  StrCpy $1 $INSTDIR $0
  ${If} $1 == "$APPDATA\Faber"
    StrCpy $1 $INSTDIR 1 $0
    ${If} $1 == ""
    ${OrIf} $1 == "\"
      StrCpy $2 0
    ${EndIf}
  ${EndIf}
  StrCpy $0 $2
  Pop $2
  Pop $1
  Exch $0
FunctionEnd

!ifndef EDITION
Function CheckFolder
  Call FolderFits
  Pop $0
  ${If} $0 <> 1
    MessageBox MB_ICONEXCLAMATION "$(otherFolder)"
    Abort
  ${EndIf}
FunctionEnd
!endif

; Adds `<seconds> <text>` to the data folder's update.log, in 2.0's format. 2.0's updater does not say where that is.
Function Note
  Exch $0
  Push $1
  StrCpy $1 $State
  ${If} $1 == ""
  ${AndIf} $Update = 1
  ${AndIf} ${FileExists} "$APPDATA\${PRODUCT}\update.log"
    StrCpy $1 "$APPDATA\${PRODUCT}"
  ${EndIf}
  ${If} $1 != ""
    ClearErrors
    FileOpen $2 "$1\update.log" a
    ${IfNot} ${Errors}
      Call Seconds
      Pop $1
      FileSeek $2 0 END
      FileWrite $2 "$1 $0$\n"
      FileClose $2
    ${EndIf}
    ClearErrors
  ${EndIf}
  Pop $1
  Pop $0
FunctionEnd

Function Seconds
  Push $0
  System::Call 'kernel32::GetSystemTimeAsFileTime(*l .r0)'
  System::Int64Op $0 / 10000000
  Pop $0
  System::Int64Op $0 - 11644473600
  Pop $0
  Exch $0
FunctionEnd

; Leaves the reason for the screen when Faber's own updater asked for this install.
Function NoteFailed
  ${If} $State != ""
    ClearErrors
    FileOpen $0 "$State\update-failed" w
    ${IfNot} ${Errors}
      FileWrite $0 '{"version":"${VERSION}","reason":"$Reason"}'
      FileClose $0
    ${EndIf}
    ClearErrors
  ${EndIf}
FunctionEnd

Function OpenAgain
  ${If} $Incomplete = 1
  ${OrIf} $Lock == ""
    Return
  ${EndIf}
  SetOutPath $TEMP
  ${If} $After == "tray"
    Exec '"$INSTDIR\faber.exe" --autostart'
  ${ElseIf} $After == "window"
    Exec '"$INSTDIR\faber.exe"'
  ${EndIf}
FunctionEnd

; Waits up to a minute until the Faber that asked has ended. Not until nothing runs faber.exe: a command line (a tool server
; of another program, open for days) runs it too, and goes on through the update.
Function WaitForFaber
  System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i $Pid) p .r0'
  ${If} $0 P= 0
    Return
  ${EndIf}
  System::Call 'kernel32::WaitForSingleObject(p r0, i 60000) i .r1'
  System::Call 'kernel32::CloseHandle(p r0)'
  ${If} $1 <> 0
    StrCpy $Reason "open"
    Push "install-wait Faber was still closing; the install was skipped"
    Call Note
    SetErrorLevel ${EXIT_RUNNING}
    Abort
  ${EndIf}
FunctionEnd

; Only the real product can inherit the electron-builder installation.
Function FindLegacy
  StrCpy $Legacy ""
  !if "${PRODUCT}" == "Faber"
    ReadRegStr $0 HKCU "Software\${ONEKEY}" "InstallLocation"
    ReadRegStr $1 HKCU "${ONEUNINSTALL}" "UninstallString"
    ${If} $0 != ""
    ${AndIf} $1 == '"$0\Uninstall faber.exe" /currentuser'
    ${AndIf} ${FileExists} "$0\Uninstall faber.exe"
      GetFullPathName $Legacy "$0"
    ${EndIf}
  !endif
  ClearErrors
FunctionEnd

Function PreviousFiles
  Call FindLegacy
  StrCpy $2 0
  ${If} $Legacy != ""
    GetFullPathName $0 "$INSTDIR"
    ${If} $Legacy != $0
      MessageBox MB_ICONSTOP "$(otherFolder)" /SD IDOK
      SetErrorLevel ${EXIT_FOLDER}
      Abort
    ${EndIf}
    StrCpy $2 1
    File "/oname=$Txn\before.txt" "${APPDIR}\..\one.txt"
  ${Else}
    ReadRegStr $0 HKCU "${PLACEKEY}" ""
    ReadRegStr $1 HKCU "${UNINSTKEY}" "DisplayVersion"
    StrCpy $1 $1 2
    ClearErrors
    ${If} $0 == $INSTDIR
    ${AndIf} ${FileExists} "$INSTDIR\${LIST}"
      System::Call 'kernel32::CopyFileW(w "$INSTDIR\${LIST}", w "$Txn\before.txt", i 1) i .r0'
      ${If} $0 = 0
        Abort
      ${EndIf}
    ${ElseIf} $0 == $INSTDIR
    ${AndIf} $1 == "2."
    ${AndIf} ${FileExists} "$INSTDIR\uninstall.exe"
      File "/oname=$Txn\before.txt" "${APPDIR}\..\two.txt"
    ${Else}
      CreateDirectory "$Txn\empty"
    ${EndIf}
  ${EndIf}
  WriteINIStr "$Txn\package.ini" "install" "version" "${VERSION}"
  WriteINIStr "$Txn\package.ini" "install" "size" "${SIZE_KB}"
  WriteINIStr "$Txn\package.ini" "install" "legacy" "$2"
  ${If} ${Errors}
    Abort
  ${EndIf}
FunctionEnd

Function ScheduleRetry
  ClearErrors
  WriteRegStr HKCU "${ONCEKEY}" "$RetryName" '"$EXEPATH" /S /UPDATE /D=$INSTDIR'
  ${If} ${Errors}
    Abort
  ${EndIf}
  ${If} $RetryName == "${ONCE}"
    DeleteRegValue HKCU "${ONCEKEY}" "${ONCE}-2"
  ${Else}
    DeleteRegValue HKCU "${ONCEKEY}" "${ONCE}"
  ${EndIf}
  ClearErrors
FunctionEnd

Function SwapIn
  Call ScheduleRetry
  StrCpy $Swapping 1
  !insertmacro Walk "" aside after "$New"
  ${If} $Blocked = 1
    Return
  ${EndIf}
  Call Save
  ${If} $Blocked = 1
    Return
  ${EndIf}
  !insertmacro PhaseChange saving publishing
  !insertmacro Walk "" publish after "$New"
  ${If} $Blocked = 1
    Return
  ${EndIf}
  !ifdef FAIL_AFTER_SWAP
    Delete "$INSTDIR\faber.exe"
  !endif
  Sleep 200
  !insertmacro Walk "" verify after "$INSTDIR"
  ${If} $Blocked = 1
    Return
  ${EndIf}
  !insertmacro PhaseChange publishing installed
  StrCpy $Swapping 0
  Call Finish
FunctionEnd

; The app id ties the shortcut to the window and to its notifications.
!macro SetAppId link
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
    ${If} $1 P<> 0
      ${IPersistFile::Load} $1 '("${link}", ${STGM_READWRITE})'
      ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}",.r2)'
      ${If} $2 P<> 0
        System::Call 'oleaut32::SysAllocString(w "${BUNDLEID}") p .r3'
        System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.r4'
        System::Call '*${SYSSTRUCT_PROPVARIANT}(${VT_BSTR},,&i4 $3)p.r5'
        ${IPropertyStore::SetValue} $2 '($4,$5)'
        System::Call 'oleaut32::SysFreeString(p r3)'
        System::Free $4
        System::Free $5
        ${IPropertyStore::Commit} $2 ""
        ${IUnknown::Release} $2 ""
        ${IPersistFile::Save} $1 '("${link}",1)'
      ${EndIf}
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
!macroend

Function DesktopShortcut
  SetOutPath $INSTDIR
  CreateShortcut "$DESKTOP\${PRODUCT}.lnk" "$INSTDIR\faber.exe"
  !insertmacro SetAppId "$DESKTOP\${PRODUCT}.lnk"
FunctionEnd

Section Install
  StrCpy $Reason "other"
  System::Call 'kernel32::GetTickCount() i .r0'
  StrCpy $Began $0
  Call FolderFits
  Pop $0
  ${If} $0 <> 1
    MessageBox MB_ICONSTOP "$(otherFolder)" /SD IDOK
    SetErrorLevel ${EXIT_FOLDER}
    Abort
  ${EndIf}
  CreateDirectory "$INSTDIR"
  Call LockFolder
  ClearErrors
  ${If} $After != ""
    Call WaitForFaber
  ${EndIf}
  ; Both versions are there for a moment.
  System::Call 'kernel32::GetDiskFreeSpaceExW(w "$INSTDIR", *l .r0, p 0, p 0) i .r1'
  ${If} $1 <> 0
    System::Int64Op $0 / 1024
    Pop $0
    System::Int64Op $0 < ${SIZE_KB}
    Pop $0
    ${If} $0 = 1
      StrCpy $Reason "space"
      Push "install-failed there is no room on the disk"
      Call Note
      MessageBox MB_ICONSTOP "$(noRoom)" /SD IDOK
      Abort
    ${EndIf}
  ${EndIf}
  Call Prepare
  Call PreviousFiles
  File "/oname=$Txn\after.txt" "${APPDIR}\${LIST}"
  ${If} ${Errors}
    Abort
  ${EndIf}
  Call FlushMetadata
  ${If} $Blocked = 1
    ${If} $Held == ""
      StrCpy $Reason "blocked"
      Push "install-failed could not flush metadata: $R3"
      Call Note
      MessageBox MB_ICONSTOP "$(otherFolder)" /SD IDOK
    ${EndIf}
    Abort
  ${EndIf}
  SetOutPath $New
  File /r "${APPDIR}\*.*"
  WriteUninstaller "$New\uninstall.exe"
  SetOutPath $TEMP
  ${If} ${Errors}
    Abort
  ${EndIf}
  !if "${PRODUCT}" == "FaberProbe"
    ${For} $0 1 200
      ${IfNot} ${FileExists} "$INSTDIR\wait-for-holder"
        ${Break}
      ${EndIf}
      Sleep 100
    ${Next}
  !endif
  !insertmacro Walk "" check after "$New"
  ${If} $Blocked = 1
    StrCpy $Reason "blocked"
    ${If} $Held == ""
      Push "install-failed the folder cannot take this file: $R1"
      Call Note
      MessageBox MB_ICONSTOP "$(otherFolder)" /SD IDOK
    ${Else}
      Push "install-failed a staged file could not be opened: $Held; open in: $Holder"
      Call Note
    ${EndIf}
    Abort
  ${EndIf}

  ; In a folder where no Faber is registered, a `faber.exe` may be anybody's: it moves aside, running or not.
  ${If} $After == ""
  ${AndIfNot} ${FileExists} "$Txn\empty"
    !insertmacro CloseProgram "" "$INSTDIR\faber.exe" 1
    Pop $0
    ${If} $0 <> 1
      StrCpy $Reason "open"
      SetErrorLevel ${EXIT_RUNNING}
      Abort
    ${EndIf}
  ${EndIf}
  !if "${PRODUCT}" == "FaberProbe"
    ReadEnvStr $Legacy "FABER_PROBE_LEGACY"
    ClearErrors
  !endif
  ${If} $Legacy != ""
  ${AndIf} ${FileExists} "$INSTDIR\resources\faber-sidecar.exe"
    ; A mapped executable refuses write access even when it can be renamed.
    ${For} $1 0 10
      System::Call 'kernel32::CreateFileW(w "$INSTDIR\resources\faber-sidecar.exe", i 0x40000000, i 7, p 0, i 3, i 0x00200000, p 0) p .r0'
      ${If} $0 P<> -1
      ${OrIf} $1 = 10
        ${Break}
      ${EndIf}
      !if "${PRODUCT}" == "FaberProbe"
        Delete "$INSTDIR\wait-for-sidecar"
      !endif
      Sleep 100
    ${Next}
    ${If} $0 P= -1
      StrCpy $R3 "$INSTDIR\resources\faber-sidecar.exe"
      Call FileHeld
      Push "install-failed sidecar is busy: $Held; open in: $Holder"
      Call Note
      SetErrorLevel ${EXIT_FOLDER}
      Abort
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
  ${EndIf}
  Call SwapIn
  ${If} $Blocked = 1
    StrCpy $Reason "blocked"
    Push "install-failed a file could not be replaced: $Held; open in: $Holder"
    Call Note
    Abort
  ${EndIf}

  ; An update leaves the shortcuts alone: one the person deleted does not come back, and the kept ones open the same path.
  ${If} $Update <> 1
  ${AndIf} $NoShortcuts <> 1
    SetOutPath $INSTDIR
    CreateShortcut "$SMPROGRAMS\${PRODUCT}.lnk" "$INSTDIR\faber.exe"
    !insertmacro SetAppId "$SMPROGRAMS\${PRODUCT}.lnk"
    ${If} ${Silent}
      Call DesktopShortcut
    ${EndIf}
    SetOutPath $TEMP
  ${EndIf}

  ${If} $State != ""
    Delete "$State\update-failed"
    System::Call 'kernel32::GetTickCount() i .r0'
    IntOp $0 $0 - $Began
    Push "installed in $0 ms"
    Call Note
  ${EndIf}
  ClearErrors
SectionEnd

Function .onInstSuccess
  Call OpenAgain
FunctionEnd

; Every failure ends here: an Abort above, a file that could not be written, a cancel.
Function .onInstFailed
  SetOutPath $TEMP
  ${If} $Swapping = 1
    Call Rollback
    ${If} $Incomplete = 1
      Push "install-undone not every file came back: $Held; open in: $Holder; the install goes on at the next sign-in"
      StrCpy $Held ""
    ${Else}
      Push "install-undone the failed install was undone; the same version opens"
    ${EndIf}
    Call Note
  ${ElseIf} $Phase == "preparing"
    Call Clean
  ${EndIf}
  ${If} $Incomplete <> 1
    !insertmacro TellHeld
  ${EndIf}
  Call NoteFailed
  Call OpenAgain
FunctionEnd

; ---------------------------------------------------------------- uninstaller

!insertmacro un.GetParameters
!insertmacro un.GetOptions

Function un.onInit
  SetShellVarContext current
  SetRegView 64
  ${un.GetParameters} $R0
  ClearErrors
  ${un.GetOptions} $R0 "/UPDATE" $0
  ${IfNot} ${Errors}
    StrCpy $Update 1
  ${EndIf}
  ClearErrors
FunctionEnd

; 2.0's box, with 2.0's meaning: the window's own folder, never the conversations (README, Uninstall).
!ifdef EDITION
Function un.AskWork
  MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$(editionWork)" IDOK +2
  Abort
FunctionEnd
!else
Function un.ShowDataBox
  FindWindow $1 "#32770" "" $HWNDPARENT
  System::Call 'user32::GetDpiForWindow(p r1) i .r2'
  IntOp $3 100 * $2
  IntOp $3 $3 / 96
  IntOp $4 400 * $2
  IntOp $4 $4 / 96
  IntOp $5 25 * $2
  IntOp $5 $5 / 96
  System::Call 'user32::CreateWindowExW(i 0, w "BUTTON", w "$(deleteData)", i 0x50010003, i 0, i r3, i r4, i r5, p r1, p 0, p 0, p 0) p .s'
  Pop $DataBox
  SendMessage $HWNDPARENT ${WM_GETFONT} 0 0 $1
  SendMessage $DataBox ${WM_SETFONT} $1 1
FunctionEnd

Function un.ReadDataBox
  SendMessage $DataBox ${BM_GETCHECK} 0 0 $DeleteData
FunctionEnd
!endif

!macro DropShortcut link
  !insertmacro ShortcutIs "${link}" "$INSTDIR\faber.exe"
  Pop $0
  ${If} $0 = 1
    Delete "${link}"
  ${EndIf}
!macroend

Function un.CommitRemoval
  !insertmacro PhaseChange saving removed
FunctionEnd

Section Uninstall
  Call un.LockFolder
  !insertmacro CloseProgram "un." "$INSTDIR\faber.exe" 1
  Pop $0
  !insertmacro CloseProgram "un." "$INSTDIR\bin\faber.exe" 1
  Pop $1
  ${If} $0 <> 1
  ${OrIf} $1 <> 1
    SetErrorLevel ${EXIT_RUNNING}
    Abort
  ${EndIf}
  Call un.Prepare
  System::Call 'kernel32::CopyFileW(w "$INSTDIR\${LIST}", w "$Txn\before.txt", i 1) i .r0'
  ${If} $0 = 0
    Call un.Clean
    SetErrorLevel ${EXIT_RUNNING}
    Abort
  ${EndIf}
  Call un.Save
  ${If} $Blocked = 1
    Call un.Rollback
    ${If} $Incomplete <> 1
      !insertmacro TellHeld
    ${EndIf}
    SetErrorLevel ${EXIT_RUNNING}
    Abort
  ${EndIf}
  Call un.CommitRemoval
  ${If} $Blocked = 1
    ${If} $Phase == "saving"
      Call un.Rollback
    ${EndIf}
    SetErrorLevel ${EXIT_RUNNING}
    Abort
  ${EndIf}
  !ifdef EDITION
    StrCpy $DeleteData 1
    ; The edition can reach long project paths that NSIS cannot.
    System::Call 'kernel32::SetEnvironmentVariableW(w "ELECTRON_RUN_AS_NODE", w "1")'
    ExecWait '"$Old\faber.exe" "$Old\resources\cli\src\edition_remove.js" "$APPDATA"'
    System::Call 'kernel32::SetEnvironmentVariableW(w "ELECTRON_RUN_AS_NODE", p 0)'
    ClearErrors
    ${If} ${FileExists} "$APPDATA\${PRODUCT}\*.*"
      MessageBox MB_ICONEXCLAMATION "$(editionStayed)$\n$APPDATA\${PRODUCT}" /SD IDOK
    ${EndIf}
  !endif
  Call un.Finish
  ${If} $Blocked = 1
    SetErrorLevel ${EXIT_RUNNING}
    Abort
  ${EndIf}

  ${If} $Update <> 1
    !insertmacro DropShortcut "$SMPROGRAMS\${PRODUCT}.lnk"
    !insertmacro DropShortcut "$DESKTOP\${PRODUCT}.lnk"
    DeleteRegValue HKCU "${RUNKEY}" "${PRODUCT}"
  ${EndIf}
  ${If} $DeleteData = 1
  ${AndIf} $Update <> 1
    DeleteRegKey HKCU "${PLACEKEY}"
    DeleteRegKey /ifempty HKCU "Software\${MANUFACTURER}"
    Push "$APPDATA\${BUNDLEID}"
    Call un.RemoveTree
    Push "$LOCALAPPDATA\${BUNDLEID}"
    Call un.RemoveTree
  ${EndIf}
  StrCpy $0 $Lock
  System::Call 'kernel32::CloseHandle(p r0)'
  RMDir "$INSTDIR"
SectionEnd
