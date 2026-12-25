; The Windows installer of the Electron Faber, built by scripts/dist.mjs.
;
; It keeps every place Faber 2.0's installer (Tauri's) used, so it replaces 2.0 in its own folder and 2.0 can replace it:
; per user, `Software\github\Faber` for the folder, `...\Uninstall\Faber`, `faber.exe`, `uninstall.exe`, `bin\faber.exe`,
; the shortcuts and their app id. 2.0's updater runs it as `/S /UPDATE /D=<folder>` once 2.0 has ended, reads the exit code
; (0 is done) and opens `<folder>\faber.exe` itself.
;
; The new files are written beside the old ones first and then renamed into place, `faber.exe` last. A full disk, a refused
; file or a cancel leaves the old Faber exactly as it was, and a command line still running from `bin\faber.exe` stops
; nothing: Windows lets a running program be renamed. Files Faber did not install are never touched.
;
; This Faber's own updater adds `/AFTER=window|tray /PID=<its process> /STATE="<data folder>"`: the installer then waits for it to end,
; writes `update-failed` and `update.log` as 2.0 did, and opens Faber again whatever happened.
Unicode true
ManifestDPIAware true
ManifestDPIAwareness PerMonitorV2
!ifdef FAST ; the proof builds several: larger, in seconds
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
    ReadRegStr $0 HKCU "${PLACEKEY}" ""
    ${If} $0 != ""
      StrCpy $INSTDIR $0
    ${Else}
      ; An Electron 1.0 that never became a 2.0 stays in its folder.
      ReadRegStr $0 HKCU "Software\${ONEKEY}" "InstallLocation"
      ${If} $0 != ""
      ${AndIf} ${FileExists} "$0\Uninstall faber.exe"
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

; Adds `<seconds> <text>` to the data folder's update.log, in 2.0's format.
Function Note
  Exch $0
  Push $1
  ${If} $State != ""
    Call Seconds
    Pop $1
    ClearErrors
    FileOpen $2 "$State\update.log" a
    ${IfNot} ${Errors}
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

; Renames $R3 to $R4. A file can be held for a moment by a window that is closing or by an antivirus: it is tried for some
; seconds, and half way whatever still runs this Faber is ended. Who only has the file open is left alone: most of them let it
; be renamed. Leaves $Blocked at 1 when it could not, and says who held it.
Function Move
  StrCpy $Blocked ""
  StrCpy $1 0
  ${Do}
    ClearErrors
    Rename $R3 $R4
    ${IfNot} ${Errors}
      Return
    ${EndIf}
    IntOp $1 $1 + 1
    ${If} $1 = 25
      !insertmacro CloseProgram "" "$INSTDIR\faber.exe" 0
      Pop $0
    ${EndIf}
    ${If} $1 >= 50
      StrCpy $Held $R3
      Push $R3
      Call HolderOf
      Pop $Holder
      StrCpy $Blocked 1
      Return
    ${EndIf}
    Sleep 200
  ${Loop}
FunctionEnd

; Makes the folder that holds `$R1`, a path relative to `$R2`.
Function MakeParent
  Push $0
  Push $1
  StrCpy $0 0
  ${Do}
    IntOp $0 $0 - 1
    StrCpy $1 $R1 1 $0
    ${If} $1 == ""
      ${Break}
    ${EndIf}
    ${If} $1 == "\"
      StrCpy $1 $R1 $0
      CreateDirectory "$R2\$1"
      ${Break}
    ${EndIf}
  ${Loop}
  Pop $1
  Pop $0
FunctionEnd

; Reads the next path of the list open at $R0 into $R1; empty at the end. A path that leaves its folder ends the list.
Function NextFile
  ClearErrors
  FileRead $R0 $R1
  ${If} ${Errors}
    StrCpy $R1 ""
    ClearErrors
    Return
  ${EndIf}
  ${Do}
    StrCpy $0 $R1 1 -1
    ${If} $0 == "$\n"
    ${OrIf} $0 == "$\r"
      StrCpy $R1 $R1 -1
    ${Else}
      ${Break}
    ${EndIf}
  ${Loop}
  StrCpy $1 0
  ${Do}
    StrCpy $0 $R1 1 $1
    ${If} $0 == ""
      ${Break}
    ${EndIf}
    ${If} $0 == ":"
      StrCpy $R1 ""
      Return
    ${EndIf}
    StrCpy $0 $R1 2 $1
    ${If} $0 == ".."
      StrCpy $R1 ""
      Return
    ${EndIf}
    IntOp $1 $1 + 1
  ${Loop}
FunctionEnd

; Asks Windows to write the new files to the disk now: after a power cut a renamed file could be there with nothing in it.
Function FlushNew
  FileOpen $R0 "$PLUGINSDIR\files.txt" r
  ${Do}
    Call NextFile
    ${If} $R1 == ""
      ${Break}
    ${EndIf}
    System::Call 'kernel32::CreateFileW(w "$New\$R1", i 0x40000000, i 7, p 0, i 3, i 0, p 0) p .r0'
    ${If} $0 P<> -1
      System::Call 'kernel32::FlushFileBuffers(p r0)'
      System::Call 'kernel32::CloseHandle(p r0)'
    ${EndIf}
  ${Loop}
  FileClose $R0
FunctionEnd

; Puts every new file in place, keeping what it replaces. The command line goes out first and comes in last (the list ends with
; faber.exe and then it), so nobody starts a program of one version through the command line of the other: a new one opened 2.0
; in the middle of its own update. Meanwhile a call finds nothing. It is renamed, since a tool server may be running it. An
; installer that is ended half way, by a power cut or an antivirus, leaves files of two versions that may not open: this same
; installer then runs again at the next sign-in and puts all of them in place.
Function SwapIn
  Call FlushNew
  WriteRegStr HKCU "${ONCEKEY}" "${ONCE}" '"$EXEPATH" /S /UPDATE /D=$INSTDIR'
  StrCpy $Swapping 1
  StrCpy $Blocked ""
  ${If} ${FileExists} "$INSTDIR\${COMMAND}"
    CreateDirectory "$Old\bin"
    StrCpy $R3 "$INSTDIR\${COMMAND}"
    StrCpy $R4 "$Old\${COMMAND}"
    Call Move
  ${EndIf}
  ${If} $Blocked = 1
    StrCpy $Reason "blocked"
    Push "install-failed the command line could not be replaced; open in: $Holder"
    Call Note
    Abort
  ${EndIf}
  FileOpen $R0 "$PLUGINSDIR\files.txt" r
  ${Do}
    Call NextFile
    ${If} $R1 == ""
      ${Break}
    ${EndIf}
    ${If} ${FileExists} "$INSTDIR\$R1"
      StrCpy $R2 $Old
      Call MakeParent
      StrCpy $R3 "$INSTDIR\$R1"
      StrCpy $R4 "$Old\$R1"
      Call Move
    ${EndIf}
    ${If} $Blocked <> 1
      StrCpy $R2 $INSTDIR
      Call MakeParent
      StrCpy $R3 "$New\$R1"
      StrCpy $R4 "$INSTDIR\$R1"
      Call Move
    ${EndIf}
    !ifdef DIE_ONCE ; the proof's power cut
      ${If} ${FileExists} "$INSTDIR\die-once"
        IntOp $R5 $R5 + 1
        ${If} $R5 = 10
          Delete "$INSTDIR\die-once"
          System::Call 'kernel32::TerminateProcess(p -1, i 9)'
        ${EndIf}
      ${EndIf}
    !endif
    ${If} $Blocked = 1
      FileClose $R0
      StrCpy $Reason "blocked"
      Push "install-failed a file could not be replaced: $Held; open in: $Holder"
      Call Note
      Abort
    ${EndIf}
  ${Loop}
  FileClose $R0
  ; An antivirus can take a new program away at once.
  !ifdef FAIL_AFTER_SWAP
    Delete "$INSTDIR\faber.exe"
  !endif
  Sleep 200
  ${IfNot} ${FileExists} "$INSTDIR\faber.exe"
    StrCpy $Reason "blocked"
    Push "install-failed the new program was taken away"
    Call Note
    Abort
  ${EndIf}
  StrCpy $Swapping 0
  DeleteRegValue HKCU "${ONCEKEY}" "${ONCE}"
FunctionEnd

; An installer that was ended half way left no command line: the one it moved aside comes back first, so a failure now does not
; leave Faber without one either.
Function CommandBack
  ${If} ${FileExists} "$INSTDIR\${COMMAND}"
    Return
  ${EndIf}
  FindFirst $0 $1 "$INSTDIR\.faber-old-*"
  ${DoWhile} $1 != ""
    ${If} ${FileExists} "$INSTDIR\$1\${COMMAND}"
      CreateDirectory "$INSTDIR\bin"
      Rename "$INSTDIR\$1\${COMMAND}" "$INSTDIR\${COMMAND}"
      ${Break}
    ${EndIf}
    FindNext $0 $1
  ${Loop}
  FindClose $0
  ClearErrors
FunctionEnd

; Puts back what SwapIn replaced and removes what it added. When somebody holds one of the new files by now, the files are of two
; versions: the entry for the next sign-in stays, and this installer then puts all the new ones in place.
Function SwapBack
  StrCpy $R5 ""
  ${IfNot} ${FileExists} "$New\${COMMAND}"
    Rename "$INSTDIR\${COMMAND}" "$New\${COMMAND}"
  ${EndIf}
  FileOpen $R0 "$PLUGINSDIR\files.txt" r
  ${Do}
    Call NextFile
    ${If} $R1 == ""
      ${Break}
    ${EndIf}
    StrCpy $Blocked ""
    ${If} ${FileExists} "$Old\$R1"
      ${If} ${FileExists} "$INSTDIR\$R1"
        StrCpy $R3 "$INSTDIR\$R1"
        StrCpy $R4 "$New\$R1"
        Call Move
      ${EndIf}
      ${If} $Blocked <> 1
        StrCpy $R3 "$Old\$R1"
        StrCpy $R4 "$INSTDIR\$R1"
        Call Move
      ${EndIf}
      ${If} $Blocked = 1
        StrCpy $R5 "stuck"
      ${EndIf}
    ${ElseIfNot} ${FileExists} "$New\$R1"
      Delete "$INSTDIR\$R1"
    ${EndIf}
  ${Loop}
  FileClose $R0
  ClearErrors
  StrCpy $Swapping 0
  ${If} $R5 != ""
    Push "install-undone not every file came back: $Held; open in: $Holder; the install goes on at the next sign-in"
    Call Note
    StrCpy $Held "" ; to say that nothing was changed would not be true
    Return
  ${EndIf}
  DeleteRegValue HKCU "${ONCEKEY}" "${ONCE}"
  Push "install-undone the failed install was undone; the same version opens"
  Call Note
FunctionEnd

; Removes files only the Faber before had. 2.0 left no list: all three of its files have a newer one.
Function RemoveStale
  ${If} ${FileExists} "$Old\${LIST}"
    FileOpen $R0 "$Old\${LIST}" r
    ${Do}
      Call NextFile
      ${If} $R1 == ""
        ${Break}
      ${EndIf}
      ${IfNot} ${FileExists} "$Old\$R1"
        Delete "$INSTDIR\$R1"
      ${EndIf}
    ${Loop}
    FileClose $R0
  ${EndIf}
  ; The Electron 1.0 installer's own files, and its second line in Windows' list of apps.
  ReadRegStr $0 HKCU "Software\${ONEKEY}" "InstallLocation"
  ${If} $0 == $INSTDIR
    Delete "$INSTDIR\Uninstall faber.exe"
    Delete "$INSTDIR\dxcompiler.dll"
    Delete "$INSTDIR\dxil.dll"
    Delete "$INSTDIR\resources\faber-sidecar.exe"
    Delete "$INSTDIR\resources\elevate.exe"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ONEKEY}"
    DeleteRegKey HKCU "Software\${ONEKEY}"
  ${EndIf}
FunctionEnd

; Removes the folders of this and earlier installs. A command line that still runs from one keeps it until the next time.
Function SweepFolders
  FindFirst $0 $1 "$INSTDIR\.faber-*"
  ${DoWhile} $1 != ""
    RMDir /r "$INSTDIR\$1"
    FindNext $0 $1
  ${Loop}
  FindClose $0
  ClearErrors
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
  ; Held until this process ends. A second installer gives way: two would each keep the other's half as the old Faber.
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "${BUNDLEID}-install") p .r0 ? e'
  Pop $0
  ${If} $0 = 183
    MessageBox MB_ICONSTOP "$(alreadyInstalling)" /SD IDOK
    SetErrorLevel ${EXIT_BUSY}
    Abort
  ${EndIf}

  ${If} $After != ""
    Call WaitForFaber
  ${EndIf}

  CreateDirectory $INSTDIR
  Call CommandBack
  Call SweepFolders
  System::Call 'kernel32::GetTickCount() i .r0'
  StrCpy $New "$INSTDIR\.faber-new-$0"
  StrCpy $Old "$INSTDIR\.faber-old-$0"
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
  CreateDirectory $Old
  SetOutPath $New
  File /r "${APPDIR}\*.*"
  WriteUninstaller "$New\uninstall.exe"
  ; Read while the list itself is moved: Windows does not rename an open file.
  InitPluginsDir
  File "/oname=$PLUGINSDIR\files.txt" "${APPDIR}\${LIST}"
  SetOutPath $TEMP

  ; Only now, with everything ready, is a Faber the person still has open closed. The one that asked has ended by itself.
  ${If} $After == ""
    !insertmacro CloseProgram "" "$INSTDIR\faber.exe" 1
    Pop $0
    ${If} $0 <> 1
      StrCpy $Reason "open"
      SetErrorLevel ${EXIT_RUNNING}
      Abort
    ${EndIf}
  ${EndIf}
  Call SwapIn
  Call RemoveStale
  Call SweepFolders

  WriteRegStr HKCU "${PLACEKEY}" "" $INSTDIR
  WriteRegStr HKCU "${UNINSTKEY}" "MainBinaryName" "faber.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" '"$INSTDIR\faber.exe"'
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "${MANUFACTURER}"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" '"$INSTDIR"'
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize" ${SIZE_KB}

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
  ${If} $Swapping = 1
    Call SwapBack
  ${EndIf}
  ${If} $New != ""
    SetOutPath $TEMP
    RMDir /r $New
    RMDir /r $Old
  ${EndIf}
  RMDir $INSTDIR
  Call NoteFailed
  !insertmacro TellHeld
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

Section Uninstall
  !insertmacro CloseProgram "un." "$INSTDIR\faber.exe" 1
  Pop $0
  !insertmacro CloseProgram "un." "$INSTDIR\bin\faber.exe" 1
  Pop $1
  ${If} $0 <> 1
  ${OrIf} $1 <> 1
    SetErrorLevel ${EXIT_RUNNING}
    Abort
  ${EndIf}
  ; Before anything goes: a program that somebody else holds fast would stay behind alone.
  ${For} $1 1 50
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\faber.exe", i 0x10000, i 7, p 0, i 3, i 0, p 0) p .r0 ? e'
    Pop $2
    ${If} $0 P<> -1
      System::Call 'kernel32::CloseHandle(p r0)'
    ${EndIf}
    ${If} $0 P<> -1
    ${OrIf} $2 <> 32 ; ERROR_SHARING_VIOLATION
      ${Break}
    ${EndIf}
    ${If} $1 = 50
      StrCpy $Held "$INSTDIR\faber.exe"
      Push $Held
      Call un.HolderOf
      Pop $Holder
      !insertmacro TellHeld
      SetErrorLevel ${EXIT_RUNNING}
      Abort
    ${EndIf}
    Sleep 200
  ${Next}
  SetOutPath $TEMP
  !ifdef EDITION
    StrCpy $DeleteData 1
    ; The app removes its data by itself: it reaches the long names of a project's copy, which this program does not.
    System::Call 'kernel32::SetEnvironmentVariableW(w "ELECTRON_RUN_AS_NODE", w "1")'
    ExecWait '"$INSTDIR\faber.exe" "$INSTDIR\resources\cli\src\edition_remove.js" "$APPDATA"'
    System::Call 'kernel32::SetEnvironmentVariableW(w "ELECTRON_RUN_AS_NODE", p 0)'
    ClearErrors
    ${If} ${FileExists} "$APPDATA\${PRODUCT}\*.*"
      MessageBox MB_ICONEXCLAMATION "$(editionStayed)$\n$APPDATA\${PRODUCT}" /SD IDOK
    ${EndIf}
  !endif
  ; The files this installer put there, by name (scripts/dist.mjs writes the list), then the folders they leave empty.
  !include "${UNFILES}"
  FindFirst $0 $1 "$INSTDIR\.faber-*"
  ${DoWhile} $1 != ""
    Push "$INSTDIR\$1"
    Call un.RemoveTree
    FindNext $0 $1
  ${Loop}
  FindClose $0
  RMDir $INSTDIR

  ${If} $Update <> 1
    !insertmacro DropShortcut "$SMPROGRAMS\${PRODUCT}.lnk"
    !insertmacro DropShortcut "$DESKTOP\${PRODUCT}.lnk"
    DeleteRegValue HKCU "${RUNKEY}" "${PRODUCT}"
  ${EndIf}
  DeleteRegKey HKCU "${UNINSTKEY}"
  ${If} $DeleteData = 1
  ${AndIf} $Update <> 1
    DeleteRegKey HKCU "${PLACEKEY}"
    DeleteRegKey /ifempty HKCU "Software\${MANUFACTURER}"
    Push "$APPDATA\${BUNDLEID}"
    Call un.RemoveTree
    Push "$LOCALAPPDATA\${BUNDLEID}"
    Call un.RemoveTree
  ${EndIf}
SectionEnd
