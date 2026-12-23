(function () {
	const burger = document.querySelector('.burger');
	const nav = document.getElementById('navigation');
	if (!burger || !nav) return;

	function setOpen(isOpen) {
		nav.classList.toggle('open', isOpen);
		burger.classList.toggle('open', isOpen);
		burger.setAttribute('aria-expanded', String(isOpen));
		burger.setAttribute('aria-label', isOpen ? 'Закрыть меню' : 'Открыть меню');
	}

	burger.addEventListener('click', () => setOpen(!nav.classList.contains('open')));

	/* Esc закрывает меню */
	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') setOpen(false);
	});

	/* если окно стало широким (например, телефон повернули), меню сбрасываем */
	window.matchMedia('(min-width: 961px)').addEventListener('change', (event) => {
		if (event.matches) setOpen(false);
	});
})();