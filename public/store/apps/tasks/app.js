let db = { lists: [{ id: 'inbox', name: 'Входящие' }], items: [], cur: 'inbox' };
const $ = (s) => document.querySelector(s);
const save = () => nimbus.storage.set('db', db);
const uid = () => Math.random().toString(36).slice(2, 10);
const today = () => new Date().toISOString().slice(0, 10);
function render() {
  const lists = $('#lists'); lists.textContent = '';
  for (const l of db.lists) {
    const b = document.createElement('button');
    b.className = l.id === db.cur ? 'on' : '';
    const n = db.items.filter((i) => i.list === l.id && !i.done).length;
    b.innerHTML = '<b></b><span></span>'; b.firstChild.textContent = l.name; b.lastChild.textContent = n || '';
    b.onclick = () => { db.cur = l.id; save(); render(); };
    b.ondblclick = async () => { const name = prompt('Название списка', l.name); if (name) { l.name = name.trim(); save(); render(); } };
    lists.append(b);
  }
  const list = db.lists.find((l) => l.id === db.cur) || db.lists[0];
  $('#title').textContent = list.name;
  const mine = db.items.filter((i) => i.list === list.id);
  $('#count').textContent = mine.filter((i) => !i.done).length + ' из ' + mine.length;
  const ul = $('#items'); ul.textContent = '';
  const shown = mine.filter((i) => $('#showDone').checked || !i.done).sort((a, b) => a.done - b.done || (a.due || '9').localeCompare(b.due || '9'));
  for (const it of shown) {
    const li = document.createElement('li'); li.className = it.done ? 'done' : '';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = it.done; cb.setAttribute('aria-label', 'Выполнено');
    cb.onchange = () => { it.done = cb.checked; save(); render(); };
    const t = document.createElement('span'); t.className = 't'; t.textContent = it.text;
    const d = document.createElement('span'); d.className = 'd' + (it.due && it.due < today() && !it.done ? ' late' : ''); d.textContent = it.due ? new Date(it.due + 'T12:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : '';
    const x = document.createElement('button'); x.className = 'x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Удалить');
    x.onclick = () => { db.items = db.items.filter((i) => i !== it); save(); render(); };
    li.append(cb, t, d, x); ul.append(li);
  }
  if (!shown.length) { const li = document.createElement('li'); li.style.color = 'var(--fg2)'; li.textContent = 'Дел нет'; ul.append(li); }
}
$('#add').onsubmit = (e) => {
  e.preventDefault();
  const text = $('#text').value.trim(); if (!text) return;
  db.items.push({ id: uid(), list: db.cur, text, due: $('#due').value || '', done: false });
  $('#text').value = ''; $('#due').value = ''; save(); render();
};
$('#addList').onclick = () => { const name = prompt('Название списка'); if (!name) return; const l = { id: uid(), name: name.trim() }; db.lists.push(l); db.cur = l.id; save(); render(); };
$('#clear').onclick = () => { db.items = db.items.filter((i) => !(i.list === db.cur && i.done)); save(); render(); };
$('#showDone').onchange = render;
nimbus.storage.get('db', null).then((d) => { if (d) db = d; render(); $('#text').focus(); });
