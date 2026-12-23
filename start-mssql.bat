@echo off
rem Запуск сайта с базой данных Microsoft SQL Server (вместо SQLite).
rem Перед первым запуском выполните database.sql в SQL Server Management Studio.
rem Строка подключения берётся из .env (MSSQL_CONNECTION_STRING); если её нет,
rem используется localhost + Windows-аутентификация + база BarberShop.
set "DB_TYPE=mssql"
call "%~dp0start.bat"
