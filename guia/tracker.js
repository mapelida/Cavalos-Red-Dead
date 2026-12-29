const areas = [
  {
    id: 'historia', icon: '✦', title: 'História e missões',
    tasks: [
      ['historia-epilogo', 'Concluir a história e o epílogo'],
      ['historia-honra', 'Revisar as missões opcionais de honra'],
      ['historia-companheiros', 'Revisar as atividades com companheiros de acampamento'],
      ['historia-medalhas', 'Acompanhar as medalhas de ouro das missões'],
    ],
  },
  {
    id: 'exploracao', icon: '◇', title: 'Exploração e coleções',
    tasks: [
      ['exploracao-ossos', 'Encontrar os ossos de dinossauro'],
      ['exploracao-rochas', 'Encontrar as inscrições rupestres'],
      ['exploracao-cartas', 'Organizar as cartas de cigarro'],
      ['exploracao-peixes', 'Acompanhar os peixes lendários'],
    ],
  },
  {
    id: 'desafios', icon: '✧', title: 'Desafios e compêndio',
    tasks: [
      ['desafios-progresso', 'Revisar os desafios no menu Progresso'],
      ['desafios-animais', 'Revisar os animais que faltam estudar e esfolar'],
      ['desafios-plantas', 'Registrar as plantas que ainda faltam'],
      ['desafios-total', 'Revisar as pendências de conclusão total no jogo'],
    ],
  },
  {
    id: 'online', icon: '⊕', title: 'Red Dead Online',
    tasks: [
      ['online-intro', 'Concluir a introdução do modo Online'],
      ['online-grupo', 'Revisar os troféus de atividades em grupo'],
      ['online-competicao', 'Revisar os troféus de atividades competitivas'],
      ['online-rank', 'Acompanhar o progresso de ranque'],
    ],
  },
];

const themeKey = 'caderno-cavalos-rdr2-tema';
const trackerKey = 'caderno-do-oeste-progresso-v1';
const total = areas.reduce((sum, area) => sum + area.tasks.length, 0);
const completion = new Set();
const notesByArea = new Map();
let currentArea = areas[0];

const byId = id => document.getElementById(id);
const categories = byId('category-grid');
const checklist = byId('checklist');
const taskList = byId('task-list');
const pendingOnly = byId('pending-only');
const notes = byId('notes');
const saveStatus = byId('save-status');
const themeButton = byId('theme-toggle');

try {
  const saved = JSON.parse(localStorage.getItem(trackerKey) || '{}');
  for (const area of areas) {
    for (const [id] of area.tasks) {
      if (Array.isArray(saved?.completed) && saved.completed.includes(id)) completion.add(id);
    }
    if (typeof saved?.notes?.[area.id] === 'string') notesByArea.set(area.id, saved.notes[area.id]);
  }
} catch {
  saveStatus.textContent = 'Não foi possível ler o progresso salvo neste navegador.';
}

function saveProgress() {
  try {
    const state = { completed: [...completion], notes: Object.fromEntries(notesByArea) };
    localStorage.setItem(trackerKey, JSON.stringify(state));
    saveStatus.textContent = 'Progresso salvo neste navegador';
  } catch {
    saveStatus.textContent = 'O navegador não conseguiu salvar o progresso.';
  }
}

function updateThemeButton() {
  const isLight = document.documentElement.dataset.theme === 'light';
  themeButton.textContent = isLight ? '☾ Modo escuro' : '☀ Modo claro';
}

themeButton.addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  updateThemeButton();
  try {
    localStorage.setItem(themeKey, theme);
  } catch {}
});

const categoryControls = areas.map(area => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'category';
  button.setAttribute('aria-controls', 'checklist');
  button.innerHTML = `
    <span class="category-top">
      <span class="category-icon" aria-hidden="true"></span>
      <span class="category-count"></span>
    </span>
    <span class="category-title"></span>
    <progress aria-hidden="true"></progress>
  `;
  button.querySelector('.category-icon').textContent = area.icon;
  button.querySelector('.category-title').textContent = area.title;
  const count = button.querySelector('.category-count');
  const bar = button.querySelector('progress');
  bar.max = area.tasks.length;
  button.addEventListener('click', () => {
    currentArea = area;
    renderChecklist();
    updateProgress();
    checklist.scrollIntoView({ block: 'nearest' });
  });
  categories.append(button);
  return { area, button, count, bar };
});

function updateProgress() {
  byId('overall-percent').textContent = `${Math.round(completion.size / total * 100)}%`;
  byId('overall-count').textContent = `${completion.size} de ${total} objetivos`;
  byId('overall-bar').max = total;
  byId('overall-bar').value = completion.size;

  for (const { area, button, count, bar } of categoryControls) {
    const checked = area.tasks.filter(([id]) => completion.has(id)).length;
    button.setAttribute('aria-pressed', String(area === currentArea));
    count.textContent = `${checked} / ${area.tasks.length}`;
    bar.value = checked;
  }
}

function renderChecklist() {
  byId('checklist-titulo').textContent = currentArea.title;
  notes.value = notesByArea.get(currentArea.id) || '';
  const visibleTasks = currentArea.tasks.filter(([id]) => !pendingOnly.checked || !completion.has(id));
  taskList.replaceChildren();

  for (const [id, description] of visibleTasks) {
    const row = document.createElement('label');
    row.className = 'task';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = completion.has(id);
    const text = document.createElement('span');
    text.textContent = description;
    row.append(input, text);
    taskList.append(row);
    input.addEventListener('change', () => {
      if (input.checked) completion.add(id);
      else completion.delete(id);
      saveProgress();
      updateProgress();
      if (pendingOnly.checked) {
        const nextRow = row.nextElementSibling || row.previousElementSibling;
        row.remove();
        renderEmptyState();
        (nextRow?.querySelector('input') || pendingOnly).focus();
      }
    });
  }

  renderEmptyState();
}

function renderEmptyState() {
  if (taskList.childElementCount > 0) return;
  const empty = document.createElement('p');
  empty.className = 'empty';
  empty.textContent = 'Você concluiu todos os objetivos desta área.';
  taskList.append(empty);
}

pendingOnly.addEventListener('change', renderChecklist);
notes.addEventListener('input', () => {
  notesByArea.set(currentArea.id, notes.value);
  saveProgress();
});
updateThemeButton();
updateProgress();
renderChecklist();
