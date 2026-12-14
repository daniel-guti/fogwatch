@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
echo.
echo Pega aqui tu API key de Presage (clic derecho para pegar) y presiona Enter.
echo La clave se guarda solo en apikey.txt, en esta carpeta.
echo.
set "KEY="
set /p "KEY=API key: "
if not defined KEY goto empty
> apikey.txt echo(!KEY!
echo Listo. Clave guardada.
goto done
:empty
echo No escribiste nada. No se guardo.
:done
endlocal
pause
