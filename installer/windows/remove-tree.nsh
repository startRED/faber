; Removes the folder on the stack with everything in it, but of a link in it only the link: `RMDir /r` goes through a junction
; and empties the folder it leads to, which may be anybody's.
Function un.RemoveTree
  Exch $0
  Push $1
  Push $2
  Push $3
  System::Call 'kernel32::GetFileAttributesW(w r0) i .r3'
  IntOp $3 $3 & 0x410 ; a folder, a link
  ${If} $3 = 0x10
    FindFirst $1 $2 "$0\*"
    ${DoWhile} $2 != ""
      ${If} $2 != "."
      ${AndIf} $2 != ".."
        System::Call 'kernel32::GetFileAttributesW(w "$0\$2") i .r3'
        IntOp $3 $3 & 0x10
        ${If} $3 = 0x10
          Push "$0\$2"
          Call un.RemoveTree
        ${Else}
          Delete "$0\$2"
        ${EndIf}
      ${EndIf}
      FindNext $1 $2
    ${Loop}
    FindClose $1
  ${EndIf}
  RMDir $0
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd
