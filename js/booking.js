const form = document.getElementById('bookingForm');
const select = document.getElementById('service');
const nameInput = document.getElementById('name');
const phoneInput = document.getElementById('phone');
const dateInput = document.getElementById('date');
const timeInput = document.getElementById('time');
const commentInput = document.getElementById('comment');
const consentInput = document.getElementById('consent');
const submitButton = form.querySelector('button[type="submit"]');
const requestedService = new URLSearchParams(location.search).get('service');

// Те же правила проверяются на сервере (app.py)
const PHONE_RE = /^\+?[\d\s\-()]{10,20}$/;
const NAME_RE = /^\p{L}(?:\p{L}|[ .'’-]){1,99}$/u;

const pad = n => String(n).padStart(2, '0');
function todayString() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function updateMinDate() { dateInput.min = todayString(); }

/* ---------- уведомление (toast) ---------- */
function showToast(message, type = 'success') {
    let box = document.querySelector('.toast_box');
    if (!box) {
        box = document.createElement('div');
        box.className = 'toast_box';
        box.setAttribute('role', 'status');
        document.body.append(box);
    }
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    box.append(toast);
    setTimeout(() => toast.remove(), 4500);
}

/* ---------- сообщения об ошибках под полями ---------- */
function errorElement(input) {
    const id = `error-${input.id}`;
    let el = document.getElementById(id);
    if (el) return el;
    el = document.createElement('small');
    el.id = id;
    el.className = 'field_error';
    el.setAttribute('role', 'alert');
    const box = input.closest('.form_group, .form_half, .form_comment');
    if (box) box.append(el);
    else input.closest('.form_checkbox').after(el);
    return el;
}
function setError(input, message) {
    errorElement(input).textContent = message;
    input.classList.toggle('invalid', Boolean(message));
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
    return message;
}

/* ---------- правила проверки полей ---------- */
const validators = [
    [select, () => select.value ? '' : 'Выберите услугу'],
    [nameInput, () => NAME_RE.test(nameInput.value.trim())
        ? '' : 'Введите имя: только буквы, от 2 символов'],
    [phoneInput, () => {
        const value = phoneInput.value.trim();
        const digits = value.replace(/\D/g, '');
        return PHONE_RE.test(value) && digits.length >= 10 && digits.length <= 15
            ? '' : 'Введите телефон, например +7 (999) 123-45-67';
    }],
    [dateInput, () => {
        if (!dateInput.value) return 'Выберите дату';
        return dateInput.value < todayString() ? 'Нельзя выбрать прошедшую дату' : '';
    }],
    [timeInput, () => {
        if (!timeInput.value) return 'Выберите время';
        if (dateInput.value === todayString()) {
            const now = new Date();
            if (timeInput.value <= `${pad(now.getHours())}:${pad(now.getMinutes())}`) {
                return 'Это время уже прошло';
            }
        }
        return '';
    }],
    [commentInput, () => commentInput.value.length > 500 ? 'Не более 500 символов' : ''],
    [consentInput, () => consentInput.checked ? '' : 'Нужно согласие на обработку данных']
];

validators.forEach(([input, check]) => {
    const eventName = input.type === 'checkbox' || input.tagName === 'SELECT' ? 'change' : 'input';
    input.addEventListener(eventName, () => { if (input.classList.contains('invalid')) setError(input, check()); });
    if (input.type !== 'checkbox') {
        input.addEventListener('blur', () => { if (input.value) setError(input, check()); });
    }
});
// дата влияет на проверку времени
dateInput.addEventListener('change', () => { if (timeInput.value) setError(timeInput, validators[4][1]()); });
// в поле телефона нельзя вводить буквы
phoneInput.addEventListener('input', () => {
    phoneInput.value = phoneInput.value.replace(/[^\d+\s\-()]/g, '');
});

/* ---------- загрузка услуг из БД ---------- */
async function loadBookingServices() {
    try {
        const response = await fetch('/api/services');
        if (!response.ok) throw new Error();
        const services = await response.json();
        select.innerHTML = '<option value="">Выберите услугу</option>';
        services.forEach(service => {
            const option = document.createElement('option');
            option.value = service.ServiceID;
            option.textContent = `${service.Title} — ${Number(service.Price).toLocaleString('ru-RU')}₽`;
            select.append(option);
        });
        // ссылка «Записаться» на карточке услуги: booking.html?service=<ServiceID>
        if (requestedService && [...select.options].some(o => o.value === requestedService)) {
            select.value = requestedService;
        }
    } catch {
        select.innerHTML = '<option value="">Не удалось загрузить услуги</option>';
        showToast('Не удалось загрузить список услуг. Проверьте подключение к серверу.', 'error');
    }
}

/* ---------- отправка ---------- */
form.addEventListener('submit', async event => {
    event.preventDefault();
    updateMinDate();
    let firstInvalid = null;
    validators.forEach(([input, check]) => {
        if (setError(input, check()) && !firstInvalid) firstInvalid = input;
    });
    if (firstInvalid) { firstInvalid.focus(); return; }

    const payload = {
        service_id: Number(select.value),
        name: nameInput.value.trim(),
        phone: phoneInput.value.trim(),
        date: dateInput.value,
        time: timeInput.value,
        comment: commentInput.value.trim()
    };
    submitButton.disabled = true;
    try {
        const response = await fetch('/api/orders', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Не удалось отправить заявку');
        showToast(result.message || 'Заявка успешно отправлена');
        form.reset();
        validators.forEach(([input]) => setError(input, ''));
    } catch (error) {
        showToast(error.message || 'Ошибка соединения с сервером', 'error');
    } finally {
        submitButton.disabled = false;
    }
});

updateMinDate();
loadBookingServices();
