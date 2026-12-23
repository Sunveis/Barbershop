const $ = selector => document.querySelector(selector);
const filterButtons = document.querySelectorAll('.filters button');
const viewButtons = document.querySelectorAll('.views button');
const list = $('.requests');
const schedule = $('.schedule');
const timeline = $('.timeline');
const empty = $('.empty');
const dayInput = $('.day_input');
const dialog = $('.edit_dialog');
const editForm = $('#editForm');
const fields = editForm.elements;
const formError = $('.form_error');
const phoneField = createPhoneField(editForm.querySelector('.phone_field'), 'editPhone');

const statusLabels = { new: 'Новая', confirmed: 'Подтверждена', done: 'Выполнена', canceled: 'Отменена' };
const NAME_RE = /^\p{L}+(?:(?:[ '’-]|\. ?)\p{L}+)*\.?$/u;
const OPEN_HOUR = 10, CLOSE_HOUR = 21;
const HOUR_HEIGHT = 92; // пикселей на час в графике

const pad = n => String(n).padStart(2, '0');
const dateString = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (day, count) => {
    const d = new Date(`${day}T00:00`);
    d.setDate(d.getDate() + count);
    return dateString(d);
};
const minutesOf = order => Number(order.OrderDate.slice(11, 13)) * 60 + Number(order.OrderDate.slice(14, 16));
const clock = minutes => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const timeRange = order => `${clock(minutesOf(order))}–${clock(minutesOf(order) + order.DurationMinutes)}`;

let currentFilter = 'all', currentView = 'timeline', currentDay = dateString(new Date());
let orders = [], services = [], editing = null;

async function api(url, options = {}) {
    const response = await fetch(url, {
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, ...options
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) { location.href = '/admin-login'; throw new Error('Требуется авторизация'); }
    if (!response.ok) throw new Error(data.error || 'Ошибка запроса');
    return data;
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

const badge = code => element('span', `badge status_${code}`, statusLabels[code] || code);
const visibleOrders = () => orders.filter(o => currentFilter === 'all' || o.StatusCode === currentFilter);

/* ---------- действия ---------- */
async function changeStatus(order, code) {
    try {
        await api(`/api/orders/${order.OrderID}/status`, { method: 'PATCH', body: JSON.stringify({ status: code }) });
    } catch (error) { alert(error.message); }
    await loadOrders();
}
async function deleteOrder(order) {
    if (!confirm('Удалить заявку?')) return;
    try {
        await api(`/api/orders/${order.OrderID}`, { method: 'DELETE' });
        if (dialog.open) dialog.close();
    } catch (error) { alert(error.message); }
    await loadOrders();
}

/* ---------- список ---------- */
function renderList(visible) {
    list.innerHTML = '';
    visible.forEach(order => {
        const article = element('article', `request status_${order.StatusCode}`);
        const info = element('div', 'request_info');
        const heading = element('p');
        heading.append(badge(order.StatusCode), element('strong', '', order.ServiceTitle),
            element('span', 'muted', ` · ${new Date(order.OrderDate).toLocaleDateString('ru-RU')}, ${timeRange(order)}`));
        const client = element('p', '', `${order.ClientName} · `);
        const phone = element('a', '', formatPhone(order.ClientPhone));
        phone.href = `tel:${order.ClientPhone}`;
        client.append(phone);
        info.append(heading, client,
            element('p', 'comment muted', order.Comment || 'Без комментария'),
            element('p', 'created', `Заявка №${order.OrderID} · Создана ${new Date(order.CreatedAt).toLocaleString('ru-RU')}`));

        const actions = element('div', 'request_actions');
        const select = element('select');
        select.setAttribute('aria-label', 'Статус заявки');
        Object.entries(statusLabels).forEach(([code, label]) =>
            select.add(new Option(label, code, false, code === order.StatusCode)));
        select.addEventListener('change', () => changeStatus(order, select.value));
        const edit = element('button', 'edit', 'Изменить');
        edit.type = 'button';
        edit.addEventListener('click', () => openEditor(order));
        const remove = element('button', 'delete', 'Удалить');
        remove.type = 'button';
        remove.addEventListener('click', () => deleteOrder(order));
        actions.append(select, edit, remove);
        article.append(info, actions);
        list.append(article);
    });
}

/* ---------- график ---------- */
// Пересекающиеся записи (отменённая и новая на то же время) ставим в соседние колонки
function placeInColumns(dayOrders) {
    const sorted = [...dayOrders].sort((a, b) => minutesOf(a) - minutesOf(b));
    const placed = [];
    let group = [], columnEnds = [], groupEnd = 0;
    const closeGroup = () => {
        group.forEach(item => placed.push({ ...item, columns: columnEnds.length }));
        group = []; columnEnds = [];
    };
    sorted.forEach(order => {
        const start = minutesOf(order), end = start + order.DurationMinutes;
        if (start >= groupEnd) closeGroup();
        let column = columnEnds.findIndex(columnEnd => columnEnd <= start);
        if (column === -1) column = columnEnds.length;
        columnEnds[column] = end;
        groupEnd = Math.max(groupEnd, end);
        group.push({ order, column });
    });
    closeGroup();
    return placed;
}

function renderWeek(visible) {
    const week = $('.week');
    week.innerHTML = '';
    const weekday = (new Date(`${currentDay}T00:00`).getDay() + 6) % 7;
    for (let i = 0; i < 7; i++) {
        const day = addDays(currentDay, i - weekday);
        const date = new Date(`${day}T00:00`);
        const dayOrders = visible.filter(o => o.OrderDate.startsWith(day));
        const button = element('button', day === currentDay ? 'active' : '');
        button.type = 'button';
        button.setAttribute('aria-label', `${date.toLocaleDateString('ru-RU')}, заявок: ${dayOrders.length}`);
        const dots = element('span', 'dots');
        dayOrders.slice(0, 4).forEach(o => dots.append(element('i', `status_${o.StatusCode}`)));
        button.append(element('small', '', date.toLocaleDateString('ru-RU', { weekday: 'short' })),
            element('b', '', date.getDate()),
            element('span', 'count', dayOrders.length || '—'), dots);
        button.addEventListener('click', () => showDay(day));
        week.append(button);
    }
}

function renderTimeline(visible) {
    renderWeek(visible);
    dayInput.value = currentDay;
    $('.day_title').textContent = new Date(`${currentDay}T00:00`)
        .toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

    const dayOrders = visible.filter(o => o.OrderDate.startsWith(currentDay));
    // старые записи вне часов работы тоже должны быть видны
    const firstHour = Math.min(OPEN_HOUR, ...dayOrders.map(o => Math.floor(minutesOf(o) / 60)));
    const lastHour = Math.max(CLOSE_HOUR, ...dayOrders.map(o => Math.ceil((minutesOf(o) + o.DurationMinutes) / 60)));
    const y = minutes => (minutes - firstHour * 60) / 60 * HOUR_HEIGHT;

    timeline.innerHTML = '';
    timeline.style.height = `${y(lastHour * 60)}px`;
    timeline.style.setProperty('--hour', `${HOUR_HEIGHT}px`);
    for (let hour = firstHour; hour <= lastHour; hour++) {
        const label = element('span', 'hour', `${pad(hour)}:00`);
        label.style.top = `${y(hour * 60)}px`;
        timeline.append(label);
    }
    const area = element('div', 'events');
    placeInColumns(dayOrders).forEach(({ order, column, columns }) => {
        const block = element('button', `event status_${order.StatusCode}`);
        block.type = 'button';
        block.style.top = `${y(minutesOf(order))}px`;
        block.style.height = `${order.DurationMinutes / 60 * HOUR_HEIGHT - 2}px`;
        block.style.left = `${column / columns * 100}%`;
        block.style.width = `calc(${100 / columns}% - 4px)`;
        block.title = `${timeRange(order)} · ${order.ClientName} · ${order.ServiceTitle} · ${statusLabels[order.StatusCode]}`;
        const first = element('span', 'event_line');
        first.append(element('b', '', timeRange(order)), ` ${order.ClientName}`);
        block.append(first, element('span', 'event_line', `${statusLabels[order.StatusCode]} · ${order.ServiceTitle}`));
        block.addEventListener('click', () => openEditor(order));
        area.append(block);
    });
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    if (currentDay === dateString(now) && nowMinutes >= firstHour * 60 && nowMinutes <= lastHour * 60) {
        const line = element('div', 'now');
        line.style.top = `${y(nowMinutes)}px`;
        area.append(line);
    }
    timeline.append(area);
}

function render() {
    const visible = visibleOrders();
    const isList = currentView === 'list';
    list.hidden = !isList;
    schedule.hidden = isList;
    if (isList) renderList(visible);
    else renderTimeline(visible);

    const count = isList ? visible.length : visible.filter(o => o.OrderDate.startsWith(currentDay)).length;
    empty.hidden = count > 0;
    empty.textContent = currentFilter !== 'all' ? 'Заявок с таким статусом нет'
        : isList ? 'Заявок пока нет' : 'На этот день записей нет';
}

function showDay(day) {
    if (!day) return;
    currentDay = day;
    render();
}

/* ---------- редактирование ---------- */
let timeRequest = 0;
async function loadTimes(wanted) {
    const request = ++timeRequest;
    const { date, service, time } = fields;
    time.innerHTML = '';
    if (!date.value || !service.value) return;
    const query = new URLSearchParams({ date: date.value, service_id: service.value, exclude: editing.OrderID, edit: 1 });
    try {
        const { slots } = await api(`/api/slots?${query}`);
        if (request !== timeRequest) return;
        // исходное время заявки оставляем в списке, даже если это старая запись не по сетке
        const original = editing.OrderDate.slice(11, 16);
        const unchanged = date.value === editing.OrderDate.slice(0, 10) && Number(service.value) === editing.ServiceID;
        if (unchanged && !slots.includes(original)) slots.push(original);
        if (!slots.length) time.add(new Option('Нет свободного времени', ''));
        else if (!slots.includes(wanted)) time.add(new Option('Выберите', ''));
        slots.sort().forEach(slot => time.add(new Option(slot, slot)));
        time.value = slots.includes(wanted) ? wanted : '';
    } catch (error) {
        if (request === timeRequest) formError.textContent = error.message;
    }
}

function openEditor(order) {
    editing = order;
    formError.textContent = '';
    $('#editTitle').textContent = `Заявка №${order.OrderID}`;
    editForm.querySelector('.created').textContent = `Создана ${new Date(order.CreatedAt).toLocaleString('ru-RU')}`;
    fields.service.innerHTML = '';
    services.forEach(s => fields.service.add(new Option(`${s.Title}, ${s.DurationMinutes} мин`, s.ServiceID)));
    fields.service.value = order.ServiceID;
    fields.date.value = order.OrderDate.slice(0, 10);
    fields.status.innerHTML = '';
    Object.entries(statusLabels).forEach(([code, label]) => fields.status.add(new Option(label, code)));
    fields.status.value = order.StatusCode;
    fields.client.value = order.ClientName;
    fields.comment.value = order.Comment || '';
    phoneField.set(order.ClientPhone);
    phoneField.inputs.forEach(input => input.classList.remove('invalid'));
    editForm.querySelector('.call').href = `tel:${order.ClientPhone}`;
    markStatus();
    loadTimes(order.OrderDate.slice(11, 16));
    dialog.showModal();
}

// полоса сверху окна показывает выбранный статус цветом
function markStatus() { editForm.className = `status_${fields.status.value}`; }
fields.status.addEventListener('change', markStatus);
[fields.date, fields.service].forEach(control =>
    control.addEventListener('change', () => { formError.textContent = ''; loadTimes(fields.time.value); }));

editForm.addEventListener('submit', async event => {
    event.preventDefault();
    const name = fields.client.value.normalize('NFC').trim().replace(/\s+/g, ' ');
    const phoneError = phoneField.validate();
    formError.textContent = !fields.date.value ? 'Выберите дату'
        : !fields.time.value ? 'Выберите время'
        : name.length < 2 || !NAME_RE.test(name) ? 'Имя: только буквы, от 2 символов'
        : phoneError;
    if (formError.textContent) return;
    const save = editForm.querySelector('.save');
    save.disabled = true;
    try {
        await api(`/api/orders/${editing.OrderID}`, {
            method: 'PUT',
            body: JSON.stringify({
                service_id: Number(fields.service.value), date: fields.date.value, time: fields.time.value,
                status: fields.status.value, name, phone: phoneField.value(), comment: fields.comment.value.trim()
            })
        });
        currentDay = fields.date.value;
        dialog.close();
        await loadOrders();
    } catch (error) {
        formError.textContent = error.message;
        loadTimes(fields.time.value);
    } finally {
        save.disabled = false;
    }
});
editForm.querySelector('.close').addEventListener('click', () => dialog.close());
editForm.querySelector('.cancel').addEventListener('click', () => dialog.close());
editForm.querySelector('.delete').addEventListener('click', () => deleteOrder(editing));

/* ---------- панель ---------- */
async function loadOrders() {
    try {
        [orders, services] = await Promise.all([api('/api/orders'), api('/api/services')]);
        render();
    } catch (error) { if (error.message !== 'Требуется авторизация') alert(error.message); }
}
filterButtons.forEach(button => button.addEventListener('click', () => {
    filterButtons.forEach(item => item.classList.remove('active'));
    button.classList.add('active');
    currentFilter = button.dataset.filter;
    render();
}));
viewButtons.forEach(button => button.addEventListener('click', () => {
    viewButtons.forEach(item => {
        item.classList.toggle('active', item === button);
        item.setAttribute('aria-pressed', String(item === button));
    });
    currentView = button.dataset.view;
    render();
}));
document.querySelectorAll('.arrow').forEach(button =>
    button.addEventListener('click', () => showDay(addDays(currentDay, Number(button.dataset.shift)))));
$('.today').addEventListener('click', () => showDay(dateString(new Date())));
dayInput.addEventListener('change', () => showDay(dayInput.value));
$('.logout').addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST' }); location.href = '/admin-login'; }
    catch (error) { alert(error.message); }
});
loadOrders();
