const filters = document.querySelector('[data-ui-filters]');
const cards = [...document.querySelectorAll('[data-ui-card]')];

if (filters && cards.length) {
  const selects = [...filters.querySelectorAll('select')];
  const search = filters.querySelector('[name="q"]');
  const count = document.querySelector('[data-ui-count]');
  const empty = document.querySelector('[data-ui-empty]');

  function render() {
    const terms = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    let visible = 0;
    for (const card of cards) {
      const matchesFilters = selects.every(select => !select.value || card.dataset[select.name] === select.value);
      const searchable = card.dataset.search.toLowerCase();
      const matchesSearch = terms.every(term => searchable.includes(term));
      card.hidden = !(matchesFilters && matchesSearch);
      if (!card.hidden) visible++;
    }
    count.textContent = visible + (visible === 1 ? ' screen' : ' screens');
    empty.hidden = visible !== 0;
  }

  function readUrl() {
    const params = new URLSearchParams(window.location.search);
    for (const select of selects) {
      const value = params.get(select.name);
      select.value = [...select.options].some(option => option.value === value) ? value : '';
    }
    search.value = params.get('q') ?? '';
    render();
  }

  function update() {
    const url = new URL(window.location.href);
    for (const control of [...selects, search]) {
      const value = control.value.trim();
      if (value) url.searchParams.set(control.name, value);
      else url.searchParams.delete(control.name);
    }
    history.replaceState(history.state, '', url);
    render();
  }

  readUrl();
  filters.hidden = false;
  for (const select of selects) select.addEventListener('change', update);
  search.addEventListener('input', update);
  window.addEventListener('popstate', readUrl);
}
