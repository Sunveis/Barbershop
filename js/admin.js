const filterButtons = document.querySelectorAll('.filters button');
const list = document.querySelector('.requests');
const empty = document.querySelector('.empty');
let currentFilter = 'all', orders = [];
const statusLabels = { new: 'Новая', confirmed: 'Подтверждена', done: 'Выполнена', canceled: 'Отменена' };
async function api(url, options = {}) {
    const response = await fetch(url, {
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }, ...options
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) { location.href = '/admin-login'; throw new Error('Требуется авторизация'); }
    if (!response.ok) throw new Error(data.error || 'Ошибка запроса');
    return data;
}
function renderOrders() {
    const visible = orders.filter(order => currentFilter === 'all' || order.StatusCode === currentFilter);
    list.innerHTML = '';
    visible.forEach(order => {
        const article = document.createElement('article'); article.className = 'request';
        const info = document.createElement('div'); info.className = 'request_info';
        const heading = document.createElement('p');
        const strong = document.createElement('strong'); strong.textContent = order.ServiceTitle;
        const date = document.createElement('span'); date.className = 'muted';
        date.textContent = ` · ${new Date(order.OrderDate).toLocaleString('ru-RU')}`;
        heading.append(strong, date);
        const client = document.createElement('p'); client.append(document.createTextNode(`${order.ClientName} · `));
        const phone = document.createElement('a'); phone.href = `tel:${order.ClientPhone}`; phone.textContent = order.ClientPhone;
        client.append(phone);
        const comment = document.createElement('p'); comment.className = 'comment muted';
        comment.textContent = order.Comment || 'Без комментария';
        const created = document.createElement('p'); created.className = 'created';
        created.textContent = `Заявка №${order.OrderID} · Создана ${new Date(order.CreatedAt).toLocaleString('ru-RU')}`;
        info.append(heading, client, comment, created);
        const actions = document.createElement('div'); actions.className = 'request_actions';
        const select = document.createElement('select'); select.setAttribute('aria-label', 'Статус заявки');
        Object.entries(statusLabels).forEach(([code, label]) => {
            const option = document.createElement('option'); option.value = code;
            option.textContent = label; option.selected = code === order.StatusCode; select.append(option);
        });
        select.addEventListener('change', async () => {
            try {
                await api(`/api/orders/${order.OrderID}/status`, { method: 'PATCH', body: JSON.stringify({ status: select.value }) });
                order.StatusCode = select.value; renderOrders();
            } catch (error) { alert(error.message); }
        });
        const remove = document.createElement('button'); remove.type = 'button';
        remove.className = 'delete'; remove.textContent = 'Удалить';
        remove.addEventListener('click', async () => {
            if (!confirm('Удалить заявку?')) return;
            try {
                await api(`/api/orders/${order.OrderID}`, { method: 'DELETE' });
                orders = orders.filter(item => item.OrderID !== order.OrderID); renderOrders();
            } catch (error) { alert(error.message); }
        });
        actions.append(select, remove); article.append(info, actions); list.append(article);
    });
    empty.textContent = currentFilter === 'all' ? 'Заявок пока нет' : 'Заявок с таким статусом нет';
    empty.hidden = visible.length > 0;
}
async function loadOrders() {
    try { orders = await api('/api/orders'); renderOrders(); }
    catch (error) { if (error.message !== 'Требуется авторизация') alert(error.message); }
}
filterButtons.forEach(button => button.addEventListener('click', () => {
    filterButtons.forEach(item => item.classList.remove('active'));
    button.classList.add('active'); currentFilter = button.dataset.filter; renderOrders();
}));
document.querySelector('.logout')?.addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST' }); location.href = '/admin-login'; }
    catch (error) { alert(error.message); }
});
loadOrders();
