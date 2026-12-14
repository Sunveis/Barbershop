const buttons = document.querySelectorAll('.service');
const cards = document.querySelectorAll('.service_card');
const search = document.querySelector('.search');
let category = 'all';

function filterCards() {
    const query = search.value.trim().toLowerCase().replaceAll('ё', 'е');

    cards.forEach((card) => {
        const title = card.querySelector('h3').textContent.toLowerCase().replaceAll('ё', 'е');
        const inCategory = category === 'all' || card.dataset.category === category;
        card.style.display = inCategory && title.includes(query) ? '' : 'none';
    });
}

buttons.forEach((button) => {
    button.addEventListener('click', () => {
        buttons.forEach((b) => b.classList.remove('active'));
        button.classList.add('active');
        category = button.dataset.filter;
        filterCards();
    });
});

search.addEventListener('input', filterCards);
