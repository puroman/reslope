; The installer for Windows. windows.mjs gives it VERSION, NUMBERS, APP, KILOBYTES and OUT.
; It installs for one person, so it needs no administrator. It never touches the data folder, %APPDATA%\Reslope.
Unicode true
ManifestDPIAware true
RequestExecutionLevel user
SetCompressor /SOLID lzma
AllowSkipFiles off

!include MUI2.nsh
!include LogicLib.nsh
!include WinVer.nsh
!include x64.nsh

!define HOME "$LOCALAPPDATA\Programs\Reslope"
!define SCHEME "Software\Classes\dev.reslope.desktop"
!define ENTRY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Reslope"

Name "Reslope"
OutFile "${OUT}"
BrandingText "Reslope ${VERSION}"
VIProductVersion "${NUMBERS}"
VIAddVersionKey ProductName "Reslope"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey FileDescription "Reslope Setup"
VIAddVersionKey LegalCopyright ""

!define MUI_ICON "${APP}\resources\icon.ico"
!define MUI_UNICON "${APP}\resources\icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Reslope.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Windows lets nobody write to a program that runs. The app is never ended from here, because a page can hold something unfinished.
!macro waitUntilClosed PROGRAM QUESTION
  ${DoWhile} ${FileExists} "${PROGRAM}"
    ClearErrors
    FileOpen $0 "${PROGRAM}" a
    ${IfNot} ${Errors}
      FileClose $0
      ${ExitDo}
    ${EndIf}
    ${If} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${QUESTION}" /SD IDCANCEL IDCANCEL`
      SetErrorLevel 2
      Quit
    ${EndIf}
  ${Loop}
!macroend
!define COMMAND "$INSTDIR\resources\cli\bin\reslope.exe"
!macro waitUntilAllClosed
  !insertmacro waitUntilClosed "$INSTDIR\Reslope.exe" "Reslope is open. Quit it, then choose Retry."
  !insertmacro waitUntilClosed "${COMMAND}" "The command reslope is still running, maybe for an agent. End it, then choose Retry."
!macroend

; The whole folder is removed before an update, so nobody can choose another one: /D could name a folder with other files.
Function .onInit
  StrCpy $INSTDIR "${HOME}"
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "Reslope needs 64-bit Windows 10 or later." /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
FunctionEnd

Function un.onInit
  StrCpy $INSTDIR "${HOME}"
FunctionEnd

Section
  !insertmacro waitUntilAllClosed
  ; Files that the new version does not have any more.
  RMDir /r "$INSTDIR"
  SetOutPath "$INSTDIR"
  File /r "${APP}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Reslope.lnk" "$INSTDIR\Reslope.exe"

  WriteRegStr HKCU "${SCHEME}" "" "URL:Reslope"
  WriteRegStr HKCU "${SCHEME}" "URL Protocol" ""
  WriteRegStr HKCU "${SCHEME}\DefaultIcon" "" "$INSTDIR\Reslope.exe,0"
  ; SECURITY: after -- nothing in a link can be a switch of Chromium or of the app.
  WriteRegStr HKCU "${SCHEME}\shell\open\command" "" '"$INSTDIR\Reslope.exe" -- "%1"'

  WriteRegStr HKCU "${ENTRY}" "DisplayName" "Reslope"
  WriteRegStr HKCU "${ENTRY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ENTRY}" "DisplayIcon" "$INSTDIR\Reslope.exe"
  WriteRegStr HKCU "${ENTRY}" "Publisher" "Reslope"
  WriteRegStr HKCU "${ENTRY}" "URLInfoAbout" "https://reslope.dev"
  WriteRegStr HKCU "${ENTRY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ENTRY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${ENTRY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${ENTRY}" "EstimatedSize" ${KILOBYTES}
  WriteRegDWORD HKCU "${ENTRY}" "NoModify" 1
  WriteRegDWORD HKCU "${ENTRY}" "NoRepair" 1
  ; New terminals then find the command, unless the person has turned that off or has another one. The app works without it.
  nsExec::Exec '"${COMMAND}" command-line start'
  Pop $0
SectionEnd

Section Uninstall
  !insertmacro waitUntilAllClosed
  nsExec::Exec '"${COMMAND}" command-line remove'
  Pop $0
  ; A folder that a program works in cannot be removed.
  SetOutPath "$TEMP"
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\Reslope.lnk"
  DeleteRegKey HKCU "${SCHEME}"
  DeleteRegKey HKCU "${ENTRY}"
SectionEnd
