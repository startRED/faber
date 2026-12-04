; The previous Windows installer used electron-builder's per-user GUID.
!define LEGACY_INSTALL_KEY "Software\27536615-8ccf-50e9-9bb7-91b15cd04c36"
!define LEGACY_UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\27536615-8ccf-50e9-9bb7-91b15cd04c36"
Var FaberCutover

!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1
  Push $2
  StrCpy $FaberCutover 0

  ReadRegStr $0 HKCU "${LEGACY_INSTALL_KEY}" "InstallLocation"
  ReadRegStr $1 HKCU "${LEGACY_UNINSTALL_KEY}" "UninstallString"
  StrCmp $0 "" cutover_end
  StrCmp $1 '$\"$0\Uninstall faber.exe$\" /currentuser' 0 cutover_end

  StrLen $2 $0
  IntCmp $2 2 cutover_path_failed cutover_path_failed
  GetFullPathName $0 $0
  GetFullPathName $1 $INSTDIR
  IfFileExists "$0\Uninstall faber.exe" 0 cutover_end
  System::Call 'shlwapi::PathIsRootW(w r0) i .r2'
  StrCmp $2 0 0 cutover_path_failed
  System::Call 'kernel32::GetFileAttributesW(w r0) i .r2'
  IntOp $2 $2 & 0x400
  StrCmp $2 0 0 cutover_path_failed
  IfFileExists "$0\resources\*.*" 0 cutover_match
  System::Call 'kernel32::GetFileAttributesW(w "$0\resources") i .r2'
  IntOp $2 $2 & 0x400
  StrCmp $2 0 0 cutover_path_failed

  cutover_match:
  StrCmp $0 $1 cutover_selected
  ; Continue the default per-user install in place. An older custom installation must be selected explicitly.
  StrCmp $1 "$LOCALAPPDATA\Faber" 0 cutover_path_failed
  StrCmp $0 "$LOCALAPPDATA\Programs\Faber" 0 cutover_path_failed
  cutover_selected:
  ; Tauri skips its bundled WebView2 installation under /UPDATE, which the previous updater passes.
  ReadRegStr $2 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  StrCmp $2 "" 0 cutover_runtime
  ReadRegStr $2 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  StrCmp $2 "" 0 cutover_runtime
  ReadRegStr $2 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  cutover_runtime:
  StrCmp $2 "" cutover_runtime_failed
  StrCmp $2 "0.0.0.0" cutover_runtime_failed

  IfFileExists "$0\resources\faber-sidecar.exe" 0 cutover_ready
  ; Opening the existing host for writing fails while its image is still mapped.
  System::Call 'kernel32::CreateFileW(w "$0\resources\faber-sidecar.exe", i 0x40000000, i 7, p 0, i 3, i 0x00200000, p 0) p .r2'
  StrCmp $2 -1 cutover_host_running
  System::Call 'kernel32::CloseHandle(p r2)'
  cutover_ready:
  StrCpy $INSTDIR $0
  StrCpy $FaberCutover 1
  SetOutPath $INSTDIR
  Goto cutover_end

  cutover_path_failed:
  MessageBox MB_ICONSTOP "Choose the existing Faber installation folder: $0" /SD IDOK
  Goto cutover_abort
  cutover_runtime_failed:
  MessageBox MB_ICONSTOP "Install Microsoft Edge WebView2 with the manual Faber installer before updating." /SD IDOK
  Goto cutover_abort
  cutover_host_running:
  MessageBox MB_ICONSTOP "Close the previous Faber completely before installing." /SD IDOK
  cutover_abort:
  SetErrorLevel 81
  Abort
  cutover_end:
  Pop $2
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  StrCmp $FaberCutover 1 0 cutover_done
  Push $0
  ; Delete exact package files in this installation and keep unrelated files and personal data.
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i .r0'
  IntOp $0 $0 & 0x400
  StrCmp $0 0 0 cutover_cleanup_failed
  IfFileExists "$INSTDIR\resources\*.*" 0 cutover_files
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\resources") i .r0'
  IntOp $0 $0 & 0x400
  StrCmp $0 0 0 cutover_cleanup_failed
  Delete "$INSTDIR\resources\faber-sidecar.exe"
  IfFileExists "$INSTDIR\resources\faber-sidecar.exe" cutover_cleanup_failed
  Delete "$INSTDIR\resources\default_app.asar"
  Delete "$INSTDIR\resources\elevate.exe"
  Delete "$INSTDIR\resources\app.asar"
  IfFileExists "$INSTDIR\resources\app.asar" cutover_cleanup_failed
  RMDir "$INSTDIR\resources"
  cutover_files:
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\dxil.dll"
  Delete "$INSTDIR\electron_wer.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\libEGL.dll"
  Delete "$INSTDIR\libGLESv2.dll"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vulkan-1.dll"
  Delete "$INSTDIR\Uninstall faber.exe"
  IfFileExists "$INSTDIR\Uninstall faber.exe" cutover_cleanup_failed
  DeleteRegKey HKCU "${LEGACY_UNINSTALL_KEY}"
  DeleteRegKey HKCU "${LEGACY_INSTALL_KEY}"
  Pop $0
  Goto cutover_done
  cutover_cleanup_failed:
  MessageBox MB_ICONSTOP "Close Faber and run the installer again to finish removing the previous package." /SD IDOK
  SetErrorLevel 81
  Abort
  cutover_done:
!macroend
