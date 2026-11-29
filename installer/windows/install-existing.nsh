; Legacy uninstallers move every visible file. On these destinations overwrite the package in place while retaining
; the lock and any files outside the new package. Never run a recursive uninstaller on a filesystem root.
!macroundef uninstallOldVersion
!macro uninstallOldVersion ROOT_KEY
  StrCmp $FaberInstallInPlace 1 faber_keep_old_${ROOT_KEY}
  Push "${ROOT_KEY}"
  Call uninstallOldVersion
  Goto faber_old_done_${ROOT_KEY}
  faber_keep_old_${ROOT_KEY}:
  StrCpy $R0 0
  ClearErrors
  faber_old_done_${ROOT_KEY}:
!macroend
