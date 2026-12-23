const cardsContainer = document.getElementById('serviceCards');
const filterBox = document.querySelector('.service_btn');
const search = document.querySelector('.search');
let allServices = [];
let category = 'all';

const normalize = text => text.toLowerCase().replaceAll('ё', 'е');

function renderServices() {
    const query = normalize(search.value.trim());
    const filtered = allServices.filter(item =>
        (category === 'all' || String(item.CategoryID) === category) &&
        normalize(item.Title).includes(query));
    cardsContainer.innerHTML = '';
    if (!filtered.length) {
        cardsContainer.innerHTML = '<p>Услуги не найдены.</p>';
        return;
    }
    filtered.forEach(item => {
        const article = document.createElement('article');
        article.className = 'service_card';
        const img = document.createElement('img');
        img.src = item.ImageURL || 'res/logobarb.webp';
        img.alt = item.Title;
        const info = document.createElement('div');
        info.className = 'service_info';
        const title = document.createElement('h3');
        title.textContent = item.Title;
        const price = document.createElement('span');
        price.textContent = `${Number(item.Price).toLocaleString('ru-RU')}₽`;
        info.append(title, price);
        const description = document.createElement('p');
        description.textContent = item.Description || '';
        const link = document.createElement('a');
        link.href = `booking.html?service=${encodeURIComponent(item.ServiceID)}`;
        link.textContent = 'Записаться';
        article.append(img, info, description, link);
        cardsContainer.append(article);
    });
}

async function loadServices() {
    try {
        const response = await fetch('/api/services');
        if (!response.ok) throw new Error('Не удалось загрузить каталог');
        allServices = await response.json();
        renderServices();
    } catch (error) {
        cardsContainer.innerHTML = '<p>Не удалось загрузить услуги. Проверьте подключение к серверу.</p>';
        console.error(error);
    }
}

// Кнопки категорий строятся из таблицы Categories: новая категория в БД появится сама.
async function loadCategories() {
    try {
        const response = await fetch('/api/categories');
        if (!response.ok) throw new Error('Не удалось загрузить категории');
        (await response.json()).forEach(item => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'service';
            button.dataset.filter = String(item.CategoryID);
            button.textContent = item.CategoryName;
            filterBox.append(button);
        });
    } catch (error) {
        console.error(error);
    }
}

filterBox.addEventListener('click', event => {
    const button = event.target.closest('.service');
    if (!button) return;
    filterBox.querySelectorAll('.service').forEach(item => item.classList.remove('active'));
    button.classList.add('active');
    category = button.dataset.filter;
    renderServices();
});
search.addEventListener('input', renderServices);

loadCategories();
loadServices();
