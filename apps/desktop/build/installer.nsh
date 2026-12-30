; "Senden an → Lumen" in the Explorer menu of every file: a shortcut in the user's SendTo folder.
; Lumen receives the files as arguments (share.cjs) and asks where they should go.
!macro customInstall
  CreateShortCut "$SENDTO\Lumen.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0
!macroend

!macro customUnInstall
  Delete "$SENDTO\Lumen.lnk"
!macroend
