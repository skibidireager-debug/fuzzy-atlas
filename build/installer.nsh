; Fuzzy Atlas uninstaller: remove the "web browser" registration that the app adds for
; Settings > Default apps. Skipped while updating, so an update keeps Fuzzy Atlas as your browser.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Clients\StartMenuInternet\FuzzyAtlas"
    DeleteRegValue HKCU "Software\RegisteredApplications" "Fuzzy Atlas"
    DeleteRegKey HKCU "Software\Classes\FuzzyAtlasURL"
    DeleteRegKey HKCU "Software\Classes\FuzzyAtlasHTML"
  ${endIf}
!macroend
