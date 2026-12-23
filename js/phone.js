/* Поле телефона из трёх частей: страна, код оператора, номер.
   Используется на странице записи и в админке. Список стран повторяет PHONE_FORMATS в app.py. */
const PHONE_COUNTRIES = [
    { dial: '7', label: '+7 RU/KZ', code: 3, number: 7, example: ['999', '1234567'] },
    { dial: '375', label: '+375 BY', code: 2, number: 7, example: ['29', '1234567'] },
    { dial: '374', label: '+374 AM', code: 2, number: 6, example: ['91', '123456'] },
    { dial: '994', label: '+994 AZ', code: 2, number: 7, example: ['50', '1234567'] },
    { dial: '995', label: '+995 GE', code: 3, number: 6, example: ['599', '123456'] },
    { dial: '996', label: '+996 KG', code: 3, number: 6, example: ['700', '123456'] },
    { dial: '992', label: '+992 TJ', code: 2, number: 7, example: ['90', '1234567'] },
    { dial: '998', label: '+998 UZ', code: 2, number: 7, example: ['90', '1234567'] }
];

// '1234567' -> '123-45-67', '123456' -> '12-34-56'
function groupDigits(digits, total) {
    const sizes = total === 7 ? [3, 2, 2] : [2, 2, 2];
    const parts = [];
    let from = 0;
    sizes.forEach(size => {
        if (digits.length > from) parts.push(digits.slice(from, from + size));
        from += size;
    });
    return parts.join('-');
}

// Разбирает полный номер ('+7 (999) 123-45-67', '89991234567') на части
function splitPhone(text) {
    let digits = String(text).replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('8') && !String(text).trim().startsWith('+')) {
        digits = '7' + digits.slice(1);
    }
    const country = PHONE_COUNTRIES.find(c =>
        digits.startsWith(c.dial) && digits.length === c.dial.length + c.code + c.number);
    if (!country) return null;
    const rest = digits.slice(country.dial.length);
    return { country, code: rest.slice(0, country.code), number: rest.slice(country.code) };
}

// '+79991234567' -> '+7 (999) 123-45-67'
function formatPhone(value) {
    const parts = splitPhone(value);
    return parts
        ? `+${parts.country.dial} (${parts.code}) ${groupDigits(parts.number, parts.country.number)}`
        : value;
}

function createPhoneField(container, idPrefix) {
    container.innerHTML = `
        <label class="phone_part phone_country"><small>Страна</small>
            <select id="${idPrefix}Country" autocomplete="tel-country-code"></select></label>
        <label class="phone_part phone_code"><small>Код</small>
            <input type="tel" id="${idPrefix}Code" inputmode="numeric" autocomplete="tel-area-code"></label>
        <label class="phone_part phone_number"><small>Номер</small>
            <input type="tel" id="${idPrefix}Number" inputmode="numeric" autocomplete="tel-local"></label>`;
    const [select, code, number] = container.querySelectorAll('select, input');
    PHONE_COUNTRIES.forEach(c => select.add(new Option(c.label, '+' + c.dial)));

    const country = () => PHONE_COUNTRIES[select.selectedIndex];
    const digitsOf = input => input.value.replace(/\D/g, '');

    function updatePlaceholders() {
        const c = country();
        code.placeholder = c.example[0];
        number.placeholder = groupDigits(c.example[1], c.number);
    }
    function fill(parts) {
        select.selectedIndex = PHONE_COUNTRIES.indexOf(parts.country);
        updatePlaceholders();
        code.value = parts.code;
        number.value = groupDigits(parts.number, parts.country.number);
    }
    // переформатирует номер, не сбивая курсор
    function formatNumber() {
        const total = country().number;
        const before = number.value.slice(0, number.selectionStart).replace(/\D/g, '').length;
        number.value = groupDigits(digitsOf(number).slice(0, total), total);
        let position = 0;
        for (let seen = 0; position < number.value.length && seen < before; position++) {
            if (/\d/.test(number.value[position])) seen++;
        }
        if (document.activeElement === number) number.setSelectionRange(position, position);
    }

    code.addEventListener('input', () => {
        const parts = code.value.length > country().code + 1 && splitPhone(code.value); // автозаполнение целиком
        if (parts) { fill(parts); return; }
        const atEnd = code.selectionStart === code.value.length;
        code.value = digitsOf(code).slice(0, country().code);
        if (atEnd && code.value.length === country().code) number.focus();
    });
    number.addEventListener('input', formatNumber);
    number.addEventListener('keydown', event => {
        if (event.key === 'Backspace' && !number.value) { event.preventDefault(); code.focus(); }
    });
    select.addEventListener('change', () => {
        updatePlaceholders();
        code.value = digitsOf(code).slice(0, country().code);
        formatNumber();
    });
    [code, number].forEach(input => input.addEventListener('paste', event => {
        const parts = splitPhone(event.clipboardData.getData('text'));
        if (parts) {
            event.preventDefault();
            fill(parts);
            number.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }));
    updatePlaceholders();

    return {
        inputs: [select, code, number],
        value: () => select.value + digitsOf(code) + digitsOf(number),
        set(value) {
            const parts = splitPhone(value);
            if (parts) fill(parts);
            else { this.clear(); number.value = value; } // старая запись в неизвестном формате
        },
        clear() { select.selectedIndex = 0; code.value = ''; number.value = ''; updatePlaceholders(); },
        // возвращает текст ошибки или пустую строку; подсвечивает неверную часть
        validate() {
            const c = country();
            let message = '', wrong = [];
            if (!digitsOf(code) && !digitsOf(number)) { message = 'Введите номер телефона'; wrong = [code, number]; }
            else if (digitsOf(code).length !== c.code) { message = `Код оператора: ${c.code} цифры`; wrong = [code]; }
            else if (c.dial === '7' && !/^[3-9]/.test(code.value)) { message = 'Такого кода не бывает, проверьте'; wrong = [code]; }
            else if (digitsOf(number).length !== c.number) { message = `Номер: нужно ${c.number} цифр`; wrong = [number]; }
            [code, number].forEach(input => {
                input.classList.toggle('invalid', wrong.includes(input));
                input.setAttribute('aria-invalid', wrong.includes(input) ? 'true' : 'false');
            });
            return message;
        }
    };
}
