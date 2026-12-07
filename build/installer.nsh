!macro customInit
  nsExec::ExecToStack 'taskkill /F /T /IM "Resto FADEY.exe"'
  Pop $0
  Pop $1
!macroend

; Tras instalar, la app arranca (runAfterFinish) y solicita cámara/mic/notificaciones
; una sola vez en el proceso Electron (primeDesktopOsPermissions), no al abrir cocina/QR.
!macro customInstall
  ; Windows guarda en caché el icono del acceso directo: sin este aviso, al reinstalar se sigue viendo el logo anterior.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
