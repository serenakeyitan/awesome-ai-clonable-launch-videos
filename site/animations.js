const category = document.querySelector('#category');
const stage = document.querySelector('#stage');
const status = document.querySelector('#animation-status');
const grid = document.querySelector('#animation-grid');

function element(tag,text,className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function card(animation) {
  const title = animation.placeholder && !animation.title.startsWith('[Placeholder]')
    ? `[Placeholder] ${animation.title}` : animation.title;
  const node = element('article','','animation-card');
  node.append(element('h2',title),
    element('span','Locked','animation-lock'),
    element('p',`${animation.category} · ${animation.stage} · ${animation.duration_seconds}s`),
    element('p',animation.tags.join(' · ')),
    element('p',`Formats: ${animation.deliverables.map(({type,format}) => `${type} (${format})`).join(', ')}`));
  return node;
}

async function loadAnimations() {
  try {
    const response = await fetch('/launchvideo/agent/animations.json');
    if (!response.ok) throw new Error('Animation catalog unavailable');
    const {animations} = await response.json();
    const render = () => {
      const matches = animations.filter(animation => (!category.value || animation.category === category.value) &&
        (!stage.value || animation.stage === stage.value));
      grid.replaceChildren(...matches.map(card));
      status.textContent = matches.length ? `${matches.length} ${matches.length === 1 ? 'animation' : 'animations'}` : 'No animations match.';
    };
    for (const select of [category,stage]) {
      const values = [...new Set(animations.map(animation => animation[select.id]))].sort();
      for (const value of values) select.add(new Option(value,value));
      select.disabled = !values.length;
      select.addEventListener('change',render);
    }
    render();
  } catch {
    status.textContent = 'The animation library is temporarily unavailable.';
  }
}

loadAnimations();
