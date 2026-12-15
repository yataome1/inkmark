; 安装程序钩子（specs/013 FR-1309、specs/019 FR-1906）
; 1. 0.6.0 及以前把示例文档作为资源放在安装目录的 samples 中；现已编进程序，升级后删除旧文件夹。
; 2. 将 Markdown 文件关联图标指向内嵌的专属文档图标（inkmark.exe,-32513），并刷新外壳图标缓存。
!macro NSIS_HOOK_POSTINSTALL
  RMDir /r "$INSTDIR\samples"
  WriteRegStr SHCTX "Software\Classes\Inkmark.Markdown\DefaultIcon" "" "$INSTDIR\inkmark.exe,-32513"
  WriteRegStr SHCTX "Software\Classes\Inkmark.Markdown\shell\open\command" "" '"$INSTDIR\inkmark.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\Inkmark.md\DefaultIcon" "" "$INSTDIR\inkmark.exe,-32513"
  WriteRegStr SHCTX "Software\Classes\Inkmark.markdown\DefaultIcon" "" "$INSTDIR\inkmark.exe,-32513"
  WriteRegStr SHCTX "Software\Classes\Inkmark.mdown\DefaultIcon" "" "$INSTDIR\inkmark.exe,-32513"
  WriteRegStr SHCTX "Software\Classes\.md\OpenWithProgids" "Inkmark.Markdown" ""
  WriteRegStr SHCTX "Software\Classes\.markdown\OpenWithProgids" "Inkmark.Markdown" ""
  WriteRegStr SHCTX "Software\Classes\.mdown\OpenWithProgids" "Inkmark.Markdown" ""
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
