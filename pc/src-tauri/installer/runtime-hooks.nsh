!include nsDialogs.nsh

Var LibraryDirectory
Var LibraryDirectoryInput

; Hook includes are expanded before Tauri's standard pages.
Page custom LibraryDirectoryPage LibraryDirectoryLeave

Function LoadLibraryDirectory
  ${If} $LibraryDirectory == ""
    StrCpy $LibraryDirectory "$APPDATA\app.bandmixer.mk2\library"
    ClearErrors
    FileOpen $0 "$APPDATA\app.bandmixer.mk2\library-path.txt" r
    ${IfNot} ${Errors}
      FileSeek $0 2 SET
      FileReadUTF16LE $0 $LibraryDirectory
      FileClose $0
    ${EndIf}
  ${EndIf}
FunctionEnd

Function LibraryDirectoryPage
  ${If} ${Silent}
    Abort
  ${EndIf}
  ClearErrors
  ${GetOptions} $CMDLINE "/P" $0
  ${IfNot} ${Errors}
    Abort
  ${EndIf}
  Call LoadLibraryDirectory
  !insertmacro MUI_HEADER_TEXT "$(libraryDirectoryTitle)" "$(libraryDirectoryPrompt)"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 35u "$(libraryDirectoryNote)"
  Pop $0
  ${NSD_CreateDirRequest} 0 45u 78% 14u "$LibraryDirectory"
  Pop $LibraryDirectoryInput
  ${NSD_CreateBrowseButton} 80% 45u 20% 14u "$(libraryDirectoryBrowse)"
  Pop $0
  ${NSD_OnClick} $0 BrowseLibraryDirectory
  nsDialogs::Show
FunctionEnd

Function BrowseLibraryDirectory
  Pop $0
  ${NSD_GetText} $LibraryDirectoryInput $LibraryDirectory
  nsDialogs::SelectFolderDialog "$(libraryDirectoryTitle)" "$LibraryDirectory"
  Pop $0
  ${If} $0 != error
    ${NSD_SetText} $LibraryDirectoryInput $0
  ${EndIf}
FunctionEnd

Function ValidateLibraryDirectory
  ${If} $LibraryDirectory == ""
    Goto invalid_library_directory
  ${EndIf}
  ClearErrors
  CreateDirectory "$LibraryDirectory"
  ${If} ${Errors}
    Goto invalid_library_directory
  ${EndIf}
  GetFullPathName $0 "$LibraryDirectory"
  ${If} ${Errors}
  ${OrIf} $0 == ""
    Goto invalid_library_directory
  ${EndIf}
  StrCpy $LibraryDirectory $0
  ClearErrors
  GetTempFileName $0 "$LibraryDirectory"
  ${If} ${Errors}
    Goto invalid_library_directory
  ${EndIf}
  Delete "$0"
  Return
  invalid_library_directory:
    MessageBox MB_OK|MB_ICONSTOP "$(libraryDirectoryInvalid)" /SD IDOK
    Abort
FunctionEnd

Function LibraryDirectoryLeave
  ${NSD_GetText} $LibraryDirectoryInput $LibraryDirectory
  Call ValidateLibraryDirectory
FunctionEnd

; The CPU runtime is embedded in the installer. Remove old GPU runtime files
; before copying the CPU payload so upgrades cannot retain obsolete DLLs.
!macro NSIS_HOOK_PREINSTALL
  Call LoadLibraryDirectory
  Call ValidateLibraryDirectory
  RMDir /r "$INSTDIR\resources\runtime"
  RMDir /r "$INSTDIR\resources\runtime.new"
  RMDir /r "$INSTDIR\resources\runtime.previous"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  CreateDirectory "$APPDATA\app.bandmixer.mk2"
  ClearErrors
  FileOpen $0 "$APPDATA\app.bandmixer.mk2\library-path.txt.new" w
  ${If} ${Errors}
    Goto library_directory_save_failed
  ${EndIf}
  FileWriteUTF16LE /BOM $0 "$LibraryDirectory"
  FileClose $0
  ${If} ${Errors}
    Goto library_directory_save_failed
  ${EndIf}
  System::Call 'kernel32::MoveFileExW(w "$APPDATA\app.bandmixer.mk2\library-path.txt.new", w "$APPDATA\app.bandmixer.mk2\library-path.txt", i 1) i .r0'
  ${If} $0 = 0
    Goto library_directory_save_failed
  ${EndIf}
  Goto library_directory_saved
  library_directory_save_failed:
    Delete "$APPDATA\app.bandmixer.mk2\library-path.txt.new"
    MessageBox MB_OK|MB_ICONSTOP "$(libraryDirectorySaveError)" /SD IDOK
    Abort
  library_directory_saved:
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Tauri handles the full AppData deletion checkbox and preserves it on updates.
  SetShellVarContext current
  RMDir /r "$APPDATA\app.bandmixer.mk2\jobs"
  RMDir /r "$INSTDIR\resources\runtime"
  RMDir /r "$INSTDIR\resources\runtime.new"
  RMDir /r "$INSTDIR\resources\runtime.previous"
  RMDir "$INSTDIR\resources"
  RMDir "$INSTDIR"
!macroend
