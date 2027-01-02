; SPDX-FileCopyrightText: 2027 Viffr contributors
; SPDX-License-Identifier: Apache-2.0
!include "nsDialogs.nsh"
!include "LogicLib.nsh"

!macro customPageAfterChangeDir
  Var ViffrPersonal
  Var ViffrBoot
  Var ViffrKeep
  Var ViffrChoice

  Page custom ViffrStartupPage ViffrStartupLeave

  Function ViffrStartupPage
    !insertmacro MUI_HEADER_TEXT "When should Viffr start?" "Change this later in Desktop under Viffr > Windows startup."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateRadioButton} 0 0 100% 12u "Personal  -  Start when I sign in"
    Pop $ViffrPersonal
    ${NSD_CreateLabel} 11u 14u 95% 24u "Best for everyday use. Closing Desktop leaves Viffr running. Signing out can end your sessions."
    Pop $0
    ${NSD_CreateRadioButton} 0 41u 100% 12u "Always On  -  Start when Windows boots"
    Pop $ViffrBoot
    ${NSD_CreateLabel} 11u 55u 95% 38u "For a dedicated PC you trust. Access Viffr before sign-in and after sign-out. Open Desktop to finish setup with administrator approval and your Windows password."
    Pop $0

    ${If} ${FileExists} "$LOCALAPPDATA\Viffr\config\service.json"
      ${NSD_CreateRadioButton} 0 94u 100% 12u "Keep my current startup setting"
      Pop $ViffrKeep
      ${NSD_Check} $ViffrKeep
    ${Else}
      ${NSD_Check} $ViffrPersonal
    ${EndIf}
    ${If} $ViffrChoice == "always-on"
      ${NSD_Uncheck} $ViffrPersonal
      ${If} $ViffrKeep != ""
        ${NSD_Uncheck} $ViffrKeep
      ${EndIf}
      ${NSD_Check} $ViffrBoot
    ${ElseIf} $ViffrChoice == "personal"
      ${If} $ViffrKeep != ""
        ${NSD_Uncheck} $ViffrKeep
      ${EndIf}
      ${NSD_Check} $ViffrPersonal
    ${EndIf}
    ${NSD_CreateLabel} 0 113u 100% 28u "Both modes require an awake PC. Remote access needs its own setup. Restarting Windows ends live terminals."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function ViffrStartupLeave
    StrCpy $ViffrChoice "keep"
    ${NSD_GetState} $ViffrPersonal $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $ViffrChoice "personal"
    ${EndIf}
    ${NSD_GetState} $ViffrBoot $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $ViffrChoice "always-on"
    ${EndIf}
  FunctionEnd
!macroend

; No service exists until Desktop finishes first launch. Leave only an intent,
; never credentials. Silent installations leave the existing policy alone.
!macro customInstall
  ${If} $ViffrChoice != ""
    WriteRegStr HKCU "Software\Viffr\Desktop" "StartupChoice" "$ViffrChoice"
  ${EndIf}
!macroend
