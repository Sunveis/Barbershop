const form = document.getElementById('bookingForm');
const select = document.getElementById('service');
const nameInput = document.getElementById('name');
const dateInput = document.getElementById('date');
const slotsBox = document.getElementById('slots');
const slotsHint = document.getElementById('slotsHint');
const commentInput = document.getElementById('comment');
const commentCounter = document.getElementById('commentCounter');
const consentInput = document.getElementById('consent');
const submitButton = form.querySelector('button[type="submit"]');
const successDialog = document.getElementById('successDialog');
const requestedService = new URLSearchParams(location.search).get('service');
const phoneField = createPhoneField(document.getElementById('phoneField'), 'phone');

// Те же правила проверяются на сервере (app.py)
const NAME_RE = /^\p{L}+(?:(?:[ '’-]|\. ?)\p{L}+)*\.?$/u;
const BOOKING_DAYS = 60;

const pad = n => String(n).padStart(2, '0');
const dateString = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function lastDate() {
    const d = new Date();
    d.setDate(d.getDate() + BOOKING_DAYS);
    return dateString(d);
}
function updateDateLimits() {
    dateInput.min = dateString(new Date());
    dateInput.max = lastDate();
}
const cleanName = () => nameInput.value.normalize('NFC').trim().replace(/\s+/g, ' ');
const selectedTime = () => slotsBox.querySelector('input:checked')?.value || '';

/* ---------- уведомление об ошибке связи ---------- */
function showToast(message) {
    let box = document.querySelector('.toast_box');
    if (!box) {
        box = document.createElement('div');
        box.className = 'toast_box';
        box.setAttribute('role', 'alert');
        document.body.append(box);
    }
    const toast = document.createElement('div');
    toast.className = 'toast error';
    toast.textContent = message;
    box.append(toast);
    setTimeout(() => toast.remove(), 4500);
}

/* ---------- проверка полей ---------- */
const validators = {
    service: () => select.value ? '' : 'Выберите услугу',
    name: () => {
        const value = cleanName();
        if (!value) return 'Введите имя';
        return value.length >= 2 && value.length <= 100 && NAME_RE.test(value)
            ? '' : 'Только буквы, от 2 символов';
    },
    phone: () => phoneField.validate(),
    date: () => {
        if (!dateInput.value) return 'Выберите дату';
        if (dateInput.value < dateString(new Date())) return 'Нельзя выбрать прошедшую дату';
        return dateInput.value > lastDate() ? `Запись открыта на ${BOOKING_DAYS} дней вперёд` : '';
    },
    time: () => selectedTime() ? '' : 'Выберите свободное время',
    comment: () => commentInput.value.length > 500 ? 'Не более 500 символов' : '',
    consent: () => consentInput.checked ? '' : 'Без согласия мы не сможем принять заявку'
};
const controls = {
    service: select, name: nameInput, date: dateInput,
    comment: commentInput, consent: consentInput
};

function setError(field, message) {
    document.getElementById(`error-${field}`).textContent = message;
    const control = controls[field];
    if (control) {
        control.classList.toggle('invalid', Boolean(message));
        control.setAttribute('aria-invalid', message ? 'true' : 'false');
    }
    return message;
}
const hasError = field => document.getElementById(`error-${field}`).textContent !== '';
const recheck = field => { if (hasError(field)) setError(field, validators[field]()); };

Object.entries(controls).forEach(([field, control]) => {
    const eventName = control.type === 'checkbox' || control.tagName === 'SELECT' ? 'change' : 'input';
    control.addEventListener(eventName, () => recheck(field));
});
nameInput.addEventListener('blur', () => { if (nameInput.value) setError('name', validators.name()); });
phoneField.inputs.forEach(input => ['input', 'change'].forEach(name =>
    input.addEventListener(name, () => recheck('phone'))));
// телефон проверяем, когда пользователь ушёл со всех трёх его частей
document.getElementById('phoneField').addEventListener('focusout', event => {
    if (!event.currentTarget.contains(event.relatedTarget) && phoneField.value().replace(/\D/g, '').length > 3) {
        setError('phone', validators.phone());
    }
});
commentInput.addEventListener('input', () => { commentCounter.textContent = `${commentInput.value.length} / 500`; });

/* ---------- свободное время ---------- */
let slotsRequest = 0;
async function loadSlots() {
    const request = ++slotsRequest;          // ответы на устаревшие запросы игнорируем
    const previous = selectedTime();
    slotsBox.innerHTML = '';
    slotsHint.hidden = false;
    if (!select.value || !dateInput.value) { slotsHint.textContent = 'Выберите услугу и дату'; return; }
    const dateError = validators.date();
    if (dateError) { slotsHint.textContent = dateError; return; }
    slotsHint.textContent = 'Ищем свободное время...';
    try {
        const response = await fetch(`/api/slots?${new URLSearchParams({ service_id: select.value, date: dateInput.value })}`);
        if (!response.ok) throw new Error();
        const { slots } = await response.json();
        if (request !== slotsRequest) return;
        slotsHint.hidden = slots.length > 0;
        slotsHint.textContent = 'На эту дату свободного времени нет, выберите другой день';
        slots.forEach(time => {
            const label = document.createElement('label');
            label.className = 'slot';
            const radio = document.createElement('input');
            radio.type = 'radio';
            radio.name = 'time';
            radio.value = time;
            radio.checked = time === previous;
            const text = document.createElement('span');
            text.textContent = time;
            label.append(radio, text);
            slotsBox.append(label);
        });
    } catch {
        if (request === slotsRequest) slotsHint.textContent = 'Не удалось загрузить время. Выберите дату ещё раз.';
    }
}
select.addEventListener('change', loadSlots);
dateInput.addEventListener('change', () => { setError('date', dateInput.value ? validators.date() : ''); loadSlots(); });
slotsBox.addEventListener('change', () => setError('time', ''));

/* ---------- загрузка услуг из БД ---------- */
async function loadBookingServices() {
    try {
        const response = await fetch('/api/services');
        if (!response.ok) throw new Error();
        const services = await response.json();
        select.innerHTML = '<option value="">Выберите услугу</option>';
        services.forEach(service => {
            const price = Number(service.Price).toLocaleString('ru-RU');
            select.add(new Option(`${service.Title} — ${price}₽, ${service.DurationMinutes} мин`, service.ServiceID));
        });
        // ссылка «Записаться» на карточке услуги: booking.html?service=<ServiceID>
        if (requestedService && [...select.options].some(o => o.value === requestedService)) {
            select.value = requestedService;
            loadSlots();
        }
    } catch {
        select.innerHTML = '<option value="">Не удалось загрузить услуги</option>';
        showToast('Не удалось загрузить список услуг. Проверьте подключение к серверу.');
    }
}

/* ---------- окно «Заявка принята» ---------- */
function showSuccess(order) {
    const day = new Date(`${order.date}T00:00`)
        .toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
    document.getElementById('successWhen').textContent = `${day}, ${order.time}`;
    const details = document.getElementById('successDetails');
    details.innerHTML = '';
    [
        ['Номер заявки', `№${order.id}`],
        ['Услуга', order.service],
        ['Длительность', `${order.duration} мин`],
        ['Стоимость', `${Number(order.price).toLocaleString('ru-RU')}₽`],
        ['Имя', order.name],
        ['Телефон', formatPhone(order.phone)]
    ].forEach(([term, value]) => {
        const dt = document.createElement('dt'); dt.textContent = term;
        const dd = document.createElement('dd'); dd.textContent = value;
        details.append(dt, dd);
    });
    successDialog.showModal();
}
document.getElementById('successClose').addEventListener('click', () => successDialog.close());

/* ---------- отправка ---------- */
form.addEventListener('submit', async event => {
    event.preventDefault();
    updateDateLimits();
    let firstInvalid = null;
    Object.entries(validators).forEach(([field, check]) => {
        if (setError(field, check()) && !firstInvalid) firstInvalid = field;
    });
    if (firstInvalid) {
        const target = controls[firstInvalid]
            || (firstInvalid === 'phone'
                ? phoneField.inputs.find(i => i.classList.contains('invalid'))
                : slotsBox.querySelector('input'));
        if (target) target.focus();
        else document.getElementById(`error-${firstInvalid}`).scrollIntoView({ block: 'center' });
        return;
    }

    const payload = {
        service_id: Number(select.value),
        name: cleanName(),
        phone: phoneField.value(),
        date: dateInput.value,
        time: selectedTime(),
        comment: commentInput.value.trim()
    };
    submitButton.disabled = true;
    try {
        const response = await fetch('/api/orders', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (response.status === 409) {       // время успели занять
            await loadSlots();
            setError('time', result.error);
            return;
        }
        if (!response.ok) throw new Error(result.error || 'Не удалось отправить заявку');
        showSuccess(result.order);
        form.reset();
        phoneField.clear();
        commentCounter.textContent = '0 / 500';
        Object.keys(validators).forEach(field => setError(field, ''));
        document.querySelectorAll('.phone_field .invalid').forEach(i => i.classList.remove('invalid'));
        loadSlots();
    } catch (error) {
        showToast(error.message || 'Ошибка соединения с сервером');
    } finally {
        submitButton.disabled = false;
    }
});

updateDateLimits();
loadBookingServices();
