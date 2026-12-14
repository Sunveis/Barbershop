const service = new URLSearchParams(location.search).get('service');
const select = document.getElementById('service');

if (service) {
    select.value = service;
}