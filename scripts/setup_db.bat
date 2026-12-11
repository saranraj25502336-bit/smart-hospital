@echo off
setlocal
cd /d "%~dp0.."

echo ============================================
echo  Create the tables in your TiDB database
echo ============================================
echo.
echo Open the TiDB Connect window first. Copy the
echo host, the user and the password here.
echo.
set /p DBHOST=Host (like gateway01.xxx.tidbcloud.com): 
set /p DBUSER=User (it ends with .root): 
set /p DBPASS=Password: 
echo.

set "DB_HOST=%DBHOST%"
set "DB_PORT=4000"
set "DB_USER=%DBUSER%"
set "DB_PASSWORD=%DBPASS%"
set "DB_NAME=medicare_ai"

where python >nul 2>nul
if errorlevel 1 (
    py -3 scripts\init_cloud_db.py
) else (
    python scripts\init_cloud_db.py
)

echo.
echo If you see "Done", the database is ready. Go back to Render.
echo If you see an error, check the host, the user and the password.
echo.
pause
