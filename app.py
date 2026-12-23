import hmac
import os
import re
import sqlite3
import sys
import threading
import unicodedata
from datetime import date, datetime, timedelta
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

# --- Расписание (часы работы те же, что в подвале главной страницы) ---
OPEN_HOUR, CLOSE_HOUR = 10, 21
SLOT_STEP = 30          # шаг начала записи, минуты
BOOKING_DAYS = 60       # на сколько дней вперёд можно записаться
DURATIONS = {           # длительность услуг из тестовых данных, минуты
    "Классическая стрижка": 60, "Стрижка под машинку": 30, "Моделирование бороды": 30,
    "Королевское бритьё": 45, "Укладка": 30, "Уход за кожей лица": 60,
}
# Проверка занятости и запись в БД выполняются под замком,
# чтобы два одновременных запроса не заняли одно и то же время.
booking_lock = threading.Lock()

# --- Правила валидации заявки (те же правила проверяются в js/booking.js и js/phone.js) ---
# Длины равны размерам полей в database.sql
NAME_MAX, COMMENT_MAX = 100, 500
NAME_RE = re.compile(r"^[^\W\d_]+(?:(?:[ '’\-]|\. ?)[^\W\d_]+)*\.?$")
# Код страны -> цифры после него. Все телефоны хранятся в БД как +<код страны><номер>
PHONE_FORMATS = {
    "7": r"[3-9]\d{9}", "375": r"\d{9}", "374": r"\d{8}", "994": r"\d{9}",
    "995": r"\d{9}", "996": r"\d{9}", "992": r"\d{9}", "998": r"\d{9}",
}


def normalize_phone(raw):
    """'8 (999) 123-45-67' -> '+79991234567'. None, если номер неверный."""
    value = re.sub(r"[\s()\-]", "", str(raw))
    if re.fullmatch(r"8[0-9]{10}", value):
        value = "+7" + value[1:]
    for code, rest in PHONE_FORMATS.items():
        if re.fullmatch(r"\+" + code + rest, value, re.ASCII):
            return value
    return None


def db_length(value):
    """Длина так, как её считают NVARCHAR и maxlength в браузере (эмодзи = 2)."""
    return len(value.encode("utf-16-le", "surrogatepass")) // 2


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
        DurationMinutes INTEGER NOT NULL DEFAULT 60 CHECK (DurationMinutes > 0),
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
        ClientPhone TEXT NOT NULL CHECK (ClientPhone GLOB '+[1-9]*'
            AND substr(ClientPhone, 2) NOT GLOB '*[^0-9]*' AND length(ClientPhone) BETWEEN 11 AND 16),
        OrderDate TEXT NOT NULL,
        Comment TEXT,
        CreatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (ServiceID) REFERENCES Services(ServiceID),
        FOREIGN KEY (StatusID) REFERENCES Statuses(StatusID)
    );
    """)
    # База, созданная предыдущей версией: добавляем длительность и приводим телефоны к одному виду
    columns = [row[1] for row in conn.execute("PRAGMA table_info(Services)")]
    if "DurationMinutes" not in columns:
        conn.execute("ALTER TABLE Services ADD COLUMN DurationMinutes INTEGER NOT NULL DEFAULT 60")
        conn.executemany("UPDATE Services SET DurationMinutes = ? WHERE Title = ?",
                         [(minutes, title) for title, minutes in DURATIONS.items()])
    for order_id, phone in conn.execute("SELECT OrderID, ClientPhone FROM Orders").fetchall():
        fixed = normalize_phone(phone)
        if fixed and fixed != phone:
            conn.execute("UPDATE Orders SET ClientPhone = ? WHERE OrderID = ?", (fixed, order_id))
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
        conn.executemany("""INSERT INTO Services(CategoryID,Title,Description,Price,ImageURL,DurationMinutes)
                            VALUES (?,?,?,?,?,?)""", [(*row, DURATIONS[row[1]]) for row in services])
    if conn.execute("SELECT COUNT(*) FROM Statuses").fetchone()[0] == 0:
        conn.executemany("INSERT INTO Statuses(StatusName,StatusCode) VALUES (?,?)",
                         [("Новая", "new"), ("Подтверждена", "confirmed"),
                          ("Выполнена", "done"), ("Отменена", "canceled")])
    if conn.execute("SELECT COUNT(*) FROM Orders").fetchone()[0] == 0:
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        demo_orders = [
            (1, 1, "Алексей", "+79990000001", "2026-12-20 12:00:00", "Тестовая заявка", now),
            (2, 2, "Дмитрий", "+79990000002", "2026-12-21 13:30:00", "", now),
            (3, 3, "Сергей", "+79990000003", "2026-12-22 15:00:00", "Подровнять контур", now),
            (4, 4, "Михаил", "+79990000004", "2026-12-23 16:00:00", "Пример отменённой записи", now),
            (5, 1, "Андрей", "+79990000005", "2026-12-24 11:00:00", "", now),
        ]
        conn.executemany("""INSERT INTO Orders(ServiceID, StatusID, ClientName, ClientPhone, OrderDate, Comment, CreatedAt)
                            VALUES (?,?,?,?,?,?,?)""", demo_orders)
    conn.commit()
    conn.close()


def check_database():
    """Проверка подключения при старте: понятная ошибка вместо падения на первом запросе."""
    try:
        execute("SELECT COUNT(DurationMinutes) AS n FROM Services", fetch=True)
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


# ---------------------------------------------------------------- расписание
def db_time(moment):
    return moment if DB_TYPE == "mssql" else moment.strftime("%Y-%m-%d %H:%M:%S")


def parse_time(value):
    return datetime.fromisoformat(iso_date(value))


def busy_intervals(day, exclude_id=None):
    """Занятые промежутки за день. Отменённые заявки время не занимают."""
    start = datetime.combine(day, datetime.min.time())
    rows = execute("""SELECT o.OrderID, o.OrderDate, s.DurationMinutes
                      FROM Orders o
                      JOIN Services s ON s.ServiceID=o.ServiceID
                      JOIN Statuses st ON st.StatusID=o.StatusID
                      WHERE st.StatusCode <> 'canceled' AND o.OrderDate >= ? AND o.OrderDate < ?""",
                   (db_time(start), db_time(start + timedelta(days=1))), fetch=True)
    result = []
    for row in rows:
        if row["OrderID"] != exclude_id:
            begin = parse_time(row["OrderDate"])
            result.append((begin, begin + timedelta(minutes=row["DurationMinutes"])))
    return result


def overlaps(start, duration, intervals):
    end = start + timedelta(minutes=duration)
    return any(start < busy_end and busy_start < end for busy_start, busy_end in intervals)


def fits_schedule(start, duration):
    minutes = start.hour * 60 + start.minute
    return (minutes % SLOT_STEP == 0 and minutes >= OPEN_HOUR * 60
            and minutes + duration <= CLOSE_HOUR * 60)


def free_slots(day, duration, exclude_id=None, include_past=False):
    intervals = busy_intervals(day, exclude_id)
    now = datetime.now()
    slots = []
    for minutes in range(OPEN_HOUR * 60, CLOSE_HOUR * 60, SLOT_STEP):
        start = datetime.combine(day, datetime.min.time()) + timedelta(minutes=minutes)
        if (include_past or start > now) and fits_schedule(start, duration) \
                and not overlaps(start, duration, intervals):
            slots.append(start.strftime("%H:%M"))
    return slots


def find_service(service_id):
    return execute("SELECT ServiceID, Title, Price, DurationMinutes FROM Services WHERE ServiceID = ?",
                   (service_id,), fetch=True, one=True)


def read_order_form(data):
    """Проверяет поля заявки. Возвращает (значения, None) или (None, ответ с ошибкой)."""
    def fail(message, code=400):
        return None, (jsonify({"error": message}), code)

    name = " ".join(unicodedata.normalize("NFC", str(data.get("name", ""))).split())
    phone = str(data.get("phone", "")).strip()
    order_date = str(data.get("date", "")).strip()
    order_time = str(data.get("time", "")).strip()
    comment = str(data.get("comment", "")).replace("\r\n", "\n").strip()
    try:
        service_id = int(data.get("service_id"))
    except (TypeError, ValueError):
        return fail("Выберите услугу")
    if not name or not phone or not order_date or not order_time:
        return fail("Заполните все обязательные поля")
    if not (2 <= db_length(name) <= NAME_MAX and NAME_RE.match(name)):
        return fail("Имя может содержать только буквы (от 2 до 100 символов)")
    phone = normalize_phone(phone)
    if not phone:
        return fail("Проверьте номер телефона")
    if db_length(comment) > COMMENT_MAX:
        return fail("Комментарий не длиннее 500 символов")
    try:
        start = datetime.strptime(order_date + " " + order_time, "%Y-%m-%d %H:%M")
    except ValueError:
        return fail("Некорректная дата или время")
    service = find_service(service_id)
    if not service:
        return fail("Выбранная услуга не найдена", 404)
    return {"service": service, "name": name, "phone": phone, "start": start, "comment": comment}, None


def insert_order(form):
    values = (form["service"]["ServiceID"], form["name"], form["phone"],
              db_time(form["start"]), form["comment"])
    conn = connect_db()
    try:
        cur = conn.cursor()
        if DB_TYPE == "mssql":
            # CreatedAt заполняется значением по умолчанию GETDATE()
            cur.execute("""INSERT INTO Orders(ServiceID, StatusID, ClientName, ClientPhone, OrderDate, Comment)
                           OUTPUT INSERTED.OrderID VALUES (?, 1, ?, ?, ?, ?)""", values)
            order_id = cur.fetchone()[0]
        else:
            cur.execute("""INSERT INTO Orders(ServiceID, StatusID, ClientName, ClientPhone, OrderDate, Comment, CreatedAt)
                           VALUES (?, 1, ?, ?, ?, ?, ?)""",
                        (*values, datetime.now().strftime("%Y-%m-%d %H:%M:%S")))
            order_id = cur.lastrowid
        conn.commit()
        return order_id
    finally:
        conn.close()


TIME_TAKEN = "Это время уже занято, выберите другое"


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
                    s.Description, s.Price, s.ImageURL, s.DurationMinutes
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


@app.get("/api/slots")
def get_slots():
    """Свободное время на дату. Администратору (edit=1) доступны прошедшие даты и правка своей заявки."""
    try:
        day = date.fromisoformat(request.args.get("date", ""))
        service_id = int(request.args.get("service_id", ""))
        exclude = request.args.get("exclude")
        exclude = int(exclude) if exclude else None
    except ValueError:
        return jsonify({"error": "Некорректный запрос"}), 400
    service = find_service(service_id)
    if not service:
        return jsonify({"error": "Выбранная услуга не найдена"}), 404
    editing = bool(session.get("admin")) and request.args.get("edit") == "1"
    if not editing:
        exclude = None
        if not date.today() <= day <= date.today() + timedelta(days=BOOKING_DAYS):
            return jsonify({"slots": []})
    return jsonify({"slots": free_slots(day, service["DurationMinutes"], exclude, include_past=editing)})


@app.post("/api/orders")
def create_order():
    form, error = read_order_form(request.get_json(silent=True) or {})
    if error:
        return error
    start, service = form["start"], form["service"]
    if start <= datetime.now():
        return jsonify({"error": "Нельзя записаться на прошедшее время"}), 400
    if start.date() > date.today() + timedelta(days=BOOKING_DAYS):
        return jsonify({"error": f"Запись открыта на {BOOKING_DAYS} дней вперёд"}), 400
    if not fits_schedule(start, service["DurationMinutes"]):
        return jsonify({"error": f"Мы работаем с {OPEN_HOUR}:00 до {CLOSE_HOUR}:00, выберите время из списка"}), 400
    with booking_lock:
        if overlaps(start, service["DurationMinutes"], busy_intervals(start.date())):
            return jsonify({"error": TIME_TAKEN}), 409
        order_id = insert_order(form)
    return jsonify({"message": "Заявка принята", "order": {
        "id": order_id, "service": service["Title"], "price": service["Price"],
        "duration": service["DurationMinutes"], "date": start.strftime("%Y-%m-%d"),
        "time": start.strftime("%H:%M"), "name": form["name"], "phone": form["phone"]}}), 201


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
                    o.Comment, o.CreatedAt, o.ServiceID, s.Title AS ServiceTitle, s.DurationMinutes,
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


def find_order(order_id):
    return execute("""SELECT o.OrderID, o.ServiceID, o.OrderDate, s.DurationMinutes, st.StatusCode
                      FROM Orders o
                      JOIN Services s ON s.ServiceID=o.ServiceID
                      JOIN Statuses st ON st.StatusID=o.StatusID
                      WHERE o.OrderID = ?""", (order_id,), fetch=True, one=True)


def find_status(code):
    return execute("SELECT StatusID FROM Statuses WHERE StatusCode = ?", (str(code),), fetch=True, one=True)


@app.patch("/api/orders/<int:order_id>/status")
@admin_required
def update_status(order_id):
    code = str((request.get_json(silent=True) or {}).get("status", ""))
    status = find_status(code)
    if not status:
        return jsonify({"error": "Неизвестный статус"}), 400
    with booking_lock:
        order = find_order(order_id)
        if not order:
            return jsonify({"error": "Заявка не найдена"}), 404
        # отменённую заявку можно вернуть, только если её время никто не занял
        if order["StatusCode"] == "canceled" and code != "canceled":
            start = parse_time(order["OrderDate"])
            if overlaps(start, order["DurationMinutes"], busy_intervals(start.date(), order_id)):
                return jsonify({"error": "Это время уже занято другой заявкой. Измените дату или время."}), 409
        execute("UPDATE Orders SET StatusID = ? WHERE OrderID = ?", (status["StatusID"], order_id))
    return jsonify({"message": "Статус обновлён"})


@app.put("/api/orders/<int:order_id>")
@admin_required
def update_order(order_id):
    data = request.get_json(silent=True) or {}
    form, error = read_order_form(data)
    if error:
        return error
    code = str(data.get("status", ""))
    status = find_status(code)
    if not status:
        return jsonify({"error": "Неизвестный статус"}), 400
    start, service = form["start"], form["service"]
    with booking_lock:
        order = find_order(order_id)
        if not order:
            return jsonify({"error": "Заявка не найдена"}), 404
        moved = start != parse_time(order["OrderDate"]) or service["ServiceID"] != order["ServiceID"]
        restored = order["StatusCode"] == "canceled" and code != "canceled"
        if moved and not fits_schedule(start, service["DurationMinutes"]):
            return jsonify({"error": f"Услуга должна уложиться в часы работы {OPEN_HOUR}:00–{CLOSE_HOUR}:00"}), 400
        if code != "canceled" and (moved or restored) and \
                overlaps(start, service["DurationMinutes"], busy_intervals(start.date(), order_id)):
            return jsonify({"error": TIME_TAKEN}), 409
        execute("""UPDATE Orders SET ServiceID = ?, StatusID = ?, ClientName = ?, ClientPhone = ?,
                          OrderDate = ?, Comment = ? WHERE OrderID = ?""",
                (service["ServiceID"], status["StatusID"], form["name"], form["phone"],
                 db_time(start), form["comment"], order_id))
    return jsonify({"message": "Заявка изменена"})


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
        print("После обновления проекта database.sql нужно выполнить заново (появился столбец DurationMinutes).")
        sys.exit(1)
    if ADMIN_PASSWORD == DEFAULT_PASSWORD or app.secret_key == DEFAULT_SECRET:
        print("[Внимание] Используются пароль/секрет по умолчанию. Для публикации смените их в .env.")
    print(f"Barbershop server started: http://127.0.0.1:5000  (база данных: {DB_TYPE})")
    app.run(host="127.0.0.1", port=5000, debug=False)
