import hmac
import os
import re
import sqlite3
import sys
from datetime import datetime
from decimal import Decimal
from functools import wraps
from pathlib import Path, PurePosixPath

from flask import Flask, abort, jsonify, request, session, send_from_directory, redirect
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

BASE_DIR = Path(__file__).resolve().parent
DB_TYPE = os.getenv("DB_TYPE", "sqlite").strip().lower()
SQLITE_PATH = BASE_DIR / "barbershop.db"
DEFAULT_MSSQL = ("DRIVER={ODBC Driver 18 for SQL Server};SERVER=localhost;DATABASE=BarberShop;"
                 "Trusted_Connection=yes;TrustServerCertificate=yes;")

DEFAULT_SECRET = "change-this-secret-key-before-deployment"
DEFAULT_PASSWORD = "admin123"

app = Flask(__name__, static_folder=None)
app.secret_key = os.getenv("SECRET_KEY") or DEFAULT_SECRET
app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax")

ADMIN_LOGIN = os.getenv("ADMIN_LOGIN", "admin")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", DEFAULT_PASSWORD)

# --- Какие файлы можно отдавать браузеру (всё остальное, включая .env, .db и .py, закрыто) ---
PUBLIC_FILES = {
    "main.html", "booking.html", "main.css", "booking.css",
    "admin-login.css", "login.js", "api-config.js", "admin/admin.css",
}
PUBLIC_DIRS = {"res", "js"}

# --- Правила валидации заявки (те же правила проверяются в js/booking.js) ---
PHONE_RE = re.compile(r"^\+?[\d\s\-()]{10,20}$")
NAME_RE = re.compile(r"^[^\W\d_](?:[^\W\d_]|[ .'’-]){1,99}$")


# ---------------------------------------------------------------- база данных
def connect_db():
    if DB_TYPE == "mssql":
        try:
            import pyodbc
        except ImportError as exc:
            raise RuntimeError("Для MS SQL нужен пакет pyodbc: pip install pyodbc") from exc
        return pyodbc.connect(os.getenv("MSSQL_CONNECTION_STRING") or DEFAULT_MSSQL)
    conn = sqlite3.connect(SQLITE_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def normalize(value):
    """Приводит типы MS SQL к тому, что понятно JavaScript."""
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%dT%H:%M:%S")
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    return value


def iso_date(value):
    """'2026-12-20 12:00:00' (SQLite) -> '2026-12-20T12:00:00', как у MS SQL."""
    value = normalize(value)
    return value.replace(" ", "T") if isinstance(value, str) else value


def rows_as_dicts(cursor):
    columns = [column[0] for column in cursor.description]
    return [{col: normalize(val) for col, val in zip(columns, row)} for row in cursor.fetchall()]


def execute(sql, params=(), fetch=False, one=False):
    conn = connect_db()
    try:
        cur = conn.cursor()
        cur.execute(sql, params)
        if fetch:
            result = rows_as_dicts(cur)
            return (result[0] if result else None) if one else result
        conn.commit()
        return None
    finally:
        conn.close()


def init_sqlite():
    if DB_TYPE != "sqlite":
        return
    conn = sqlite3.connect(SQLITE_PATH)
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript("""
    CREATE TABLE IF NOT EXISTS Categories (
        CategoryID INTEGER PRIMARY KEY AUTOINCREMENT,
        CategoryName TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS Services (
        ServiceID INTEGER PRIMARY KEY AUTOINCREMENT,
        CategoryID INTEGER NOT NULL,
        Title TEXT NOT NULL,
        Description TEXT,
        Price NUMERIC NOT NULL CHECK (Price >= 0),
        ImageURL TEXT,
        FOREIGN KEY (CategoryID) REFERENCES Categories(CategoryID)
    );
    CREATE TABLE IF NOT EXISTS Statuses (
        StatusID INTEGER PRIMARY KEY AUTOINCREMENT,
        StatusName TEXT NOT NULL UNIQUE,
        StatusCode TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS Orders (
        OrderID INTEGER PRIMARY KEY AUTOINCREMENT,
        ServiceID INTEGER NOT NULL,
        StatusID INTEGER NOT NULL DEFAULT 1,
        ClientName TEXT NOT NULL,
        ClientPhone TEXT NOT NULL,
        OrderDate TEXT NOT NULL,
        Comment TEXT,
        CreatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (ServiceID) REFERENCES Services(ServiceID),
        FOREIGN KEY (StatusID) REFERENCES Statuses(StatusID)
    );
    """)
    if conn.execute("SELECT COUNT(*) FROM Categories").fetchone()[0] == 0:
        conn.executemany("INSERT INTO Categories(CategoryName) VALUES (?)",
                         [("Стрижки",), ("Борода",), ("Уход",)])
        services = [
            (1, "Классическая стрижка", "Стрижка ножницами и машинкой, мытьё головы.", 1800, "res/service1.webp"),
            (1, "Стрижка под машинку", "Одна насадка, чёткие линии и контур.", 1200, "res/service2.webp"),
            (2, "Моделирование бороды", "Придание формы, контур, уход маслом.", 1200, "res/service3.webp"),
            (2, "Королевское бритьё", "Горячее полотенце, опасная бритва.", 1600, "res/service4.webp"),
            (3, "Укладка", "Профессиональная укладка с текстурирующими средствами.", 800, "res/service5.webp"),
            (3, "Уход за кожей лица", "Очищение, маска, увлажнение.", 1500, "res/service6.webp"),
        ]
        conn.executemany("""INSERT INTO Services(CategoryID,Title,Description,Price,ImageURL)
                            VALUES (?,?,?,?,?)""", services)
    if conn.execute("SELECT COUNT(*) FROM Statuses").fetchone()[0] == 0:
        conn.executemany("INSERT INTO Statuses(StatusName,StatusCode) VALUES (?,?)",
                         [("Новая", "new"), ("Подтверждена", "confirmed"),
                          ("Выполнена", "done"), ("Отменена", "canceled")])
    if conn.execute("SELECT COUNT(*) FROM Orders").fetchone()[0] == 0:
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        demo_orders = [
            (1, 1, "Тестовый клиент 1", "+79990000001", "2026-12-20 12:00:00", "Тестовая заявка", now),
            (2, 2, "Тестовый клиент 2", "+79990000002", "2026-12-21 13:30:00", "", now),
            (3, 3, "Тестовый клиент 3", "+79990000003", "2026-12-22 15:00:00", "Подровнять контур", now),
            (4, 4, "Тестовый клиент 4", "+79990000004", "2026-12-23 16:00:00", "Пример отменённой записи", now),
            (5, 1, "Тестовый клиент 5", "+79990000005", "2026-12-24 11:00:00", "", now),
        ]
        conn.executemany("""INSERT INTO Orders(ServiceID, StatusID, ClientName, ClientPhone, OrderDate, Comment, CreatedAt)
                            VALUES (?,?,?,?,?,?,?)""", demo_orders)
    conn.commit()
    conn.close()


def check_database():
    """Проверка подключения при старте: понятная ошибка вместо падения на первом запросе."""
    try:
        execute("SELECT COUNT(*) AS n FROM Services", fetch=True)
        return True, ""
    except Exception as exc:  # noqa: BLE001
        hint = ""
        if DB_TYPE == "mssql":
            try:
                import pyodbc
                hint = "\nУстановленные ODBC-драйверы: " + (", ".join(pyodbc.drivers()) or "не найдены")
            except ImportError:
                pass
        return False, f"{exc}{hint}"


# ------------------------------------------------------------------ защита
def admin_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not session.get("admin"):
            return jsonify({"error": "Требуется авторизация"}), 401
        return fn(*args, **kwargs)
    return wrapper


def same(a, b):
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


# ------------------------------------------------------------------ страницы
@app.get("/")
def home():
    return send_from_directory(BASE_DIR, "main.html")


@app.get("/booking.html")
def booking_page():
    return send_from_directory(BASE_DIR, "booking.html")


@app.get("/admin-login")
def admin_login_page():
    return send_from_directory(BASE_DIR, "admin-login.html")


@app.get("/admin/admin.html")
def admin_page():
    if not session.get("admin"):
        return redirect("/admin-login")
    return send_from_directory(BASE_DIR / "admin", "admin.html")


@app.get("/<path:filename>")
def static_files(filename):
    parts = PurePosixPath(filename).parts
    allowed = filename in PUBLIC_FILES or (
        len(parts) >= 2 and parts[0] in PUBLIC_DIRS and not any(p.startswith(".") for p in parts))
    if not allowed:
        abort(404)
    return send_from_directory(BASE_DIR, filename)


# ----------------------------------------------------------------------- API
@app.get("/api/categories")
def get_categories():
    return jsonify(execute("SELECT CategoryID, CategoryName FROM Categories ORDER BY CategoryID", fetch=True))


@app.get("/api/services")
def get_services():
    category = request.args.get("category", "all")
    sql = """SELECT s.ServiceID, s.CategoryID, c.CategoryName, s.Title,
                    s.Description, s.Price, s.ImageURL
             FROM Services s JOIN Categories c ON c.CategoryID=s.CategoryID"""
    params = ()
    if category != "all":
        try:
            params = (int(category),)
        except ValueError:
            return jsonify({"error": "Некорректная категория"}), 400
        sql += " WHERE s.CategoryID = ?"
    sql += " ORDER BY s.ServiceID"
    return jsonify(execute(sql, params, fetch=True))


@app.get("/api/statuses")
def get_statuses():
    return jsonify(execute("SELECT StatusID, StatusName, StatusCode FROM Statuses ORDER BY StatusID", fetch=True))


@app.post("/api/orders")
def create_order():
    data = request.get_json(silent=True) or {}
    name = str(data.get("name", "")).strip()
    phone = str(data.get("phone", "")).strip()
    order_date = str(data.get("date", "")).strip()
    order_time = str(data.get("time", "")).strip()
    comment = str(data.get("comment", "")).strip()

    try:
        service_id = int(data.get("service_id"))
    except (TypeError, ValueError):
        return jsonify({"error": "Выберите услугу"}), 400
    if not name or not phone or not order_date or not order_time:
        return jsonify({"error": "Заполните все обязательные поля"}), 400
    if not NAME_RE.match(name):
        return jsonify({"error": "Имя может содержать только буквы (от 2 символов)"}), 400
    digits = "".join(ch for ch in phone if ch.isdigit())
    if not PHONE_RE.match(phone) or not 10 <= len(digits) <= 15:
        return jsonify({"error": "Проверьте номер телефона, например +7 (999) 123-45-67"}), 400
    if len(comment) > 500:
        return jsonify({"error": "Комментарий не длиннее 500 символов"}), 400
    try:
        chosen = datetime.strptime(order_date + " " + order_time, "%Y-%m-%d %H:%M")
    except ValueError:
        return jsonify({"error": "Некорректная дата или время"}), 400
    if chosen <= datetime.now():
        return jsonify({"error": "Нельзя записаться на прошедшее время"}), 400
    if not execute("SELECT ServiceID FROM Services WHERE ServiceID = ?", (service_id,), fetch=True, one=True):
        return jsonify({"error": "Выбранная услуга не найдена"}), 404

    if DB_TYPE == "mssql":
        # CreatedAt заполняется значением по умолчанию GETDATE()
        execute("""INSERT INTO Orders(ServiceID, StatusID, ClientName, ClientPhone, OrderDate, Comment)
                   VALUES (?, 1, ?, ?, ?, ?)""", (service_id, name, phone, chosen, comment))
    else:
        execute("""INSERT INTO Orders(ServiceID, StatusID, ClientName, ClientPhone, OrderDate, Comment, CreatedAt)
                   VALUES (?, 1, ?, ?, ?, ?, ?)""",
                (service_id, name, phone, chosen.strftime("%Y-%m-%d %H:%M:%S"), comment,
                 datetime.now().strftime("%Y-%m-%d %H:%M:%S")))
    return jsonify({"message": "Заявка успешно отправлена"}), 201


@app.post("/api/login")
def login():
    data = request.get_json(silent=True) or {}
    username = str(data.get("username", "")).strip()
    password = str(data.get("password", ""))
    if not (same(username, ADMIN_LOGIN) and same(password, ADMIN_PASSWORD)):
        return jsonify({"error": "Неверный логин или пароль"}), 401
    session.clear()
    session["admin"] = True
    return jsonify({"message": "Вход выполнен"})


@app.post("/api/logout")
@admin_required
def logout():
    session.clear()
    return jsonify({"message": "Вы вышли"})


@app.get("/api/orders")
@admin_required
def get_orders():
    sql = """SELECT o.OrderID, o.ClientName, o.ClientPhone, o.OrderDate,
                    o.Comment, o.CreatedAt, s.Title AS ServiceTitle,
                    st.StatusName, st.StatusCode
             FROM Orders o
             JOIN Services s ON s.ServiceID=o.ServiceID
             JOIN Statuses st ON st.StatusID=o.StatusID
             ORDER BY o.CreatedAt DESC, o.OrderID DESC"""
    orders = execute(sql, fetch=True)
    for order in orders:
        order["OrderDate"] = iso_date(order["OrderDate"])
        order["CreatedAt"] = iso_date(order["CreatedAt"])
    return jsonify(orders)


def order_exists(order_id):
    return execute("SELECT OrderID FROM Orders WHERE OrderID = ?", (order_id,), fetch=True, one=True)


@app.patch("/api/orders/<int:order_id>/status")
@admin_required
def update_status(order_id):
    data = request.get_json(silent=True) or {}
    code = str(data.get("status", ""))
    status = execute("SELECT StatusID FROM Statuses WHERE StatusCode = ?", (code,), fetch=True, one=True)
    if not status:
        return jsonify({"error": "Неизвестный статус"}), 400
    if not order_exists(order_id):
        return jsonify({"error": "Заявка не найдена"}), 404
    execute("UPDATE Orders SET StatusID = ? WHERE OrderID = ?", (status["StatusID"], order_id))
    return jsonify({"message": "Статус обновлён"})


@app.delete("/api/orders/<int:order_id>")
@admin_required
def delete_order(order_id):
    if not order_exists(order_id):
        return jsonify({"error": "Заявка не найдена"}), 404
    execute("DELETE FROM Orders WHERE OrderID = ?", (order_id,))
    return jsonify({"message": "Заявка удалена"})


@app.get("/api/health")
def health():
    ok, error = check_database()
    return jsonify({"status": "ok" if ok else "error", "database": DB_TYPE}), (200 if ok else 503)


@app.errorhandler(500)
def server_error(error):
    if request.path.startswith("/api/"):
        return jsonify({"error": "Ошибка сервера. Проверьте подключение к базе данных."}), 500
    return error


if __name__ == "__main__":
    init_sqlite()
    ok, error = check_database()
    if not ok:
        print(f"\n[ОШИБКА] Не удалось подключиться к базе данных ({DB_TYPE}):\n{error}\n")
        print("Проверьте .env: DB_TYPE, MSSQL_CONNECTION_STRING; а также что database.sql выполнен в SSMS.")
        sys.exit(1)
    if ADMIN_PASSWORD == DEFAULT_PASSWORD or app.secret_key == DEFAULT_SECRET:
        print("[Внимание] Используются пароль/секрет по умолчанию. Для публикации смените их в .env.")
    print(f"Barbershop server started: http://127.0.0.1:5000  (база данных: {DB_TYPE})")
    app.run(host="127.0.0.1", port=5000, debug=False)
