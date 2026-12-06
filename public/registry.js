const path = location.pathname.replace(/\/$/, '') || '/';
let profile = '';
if (path.startsWith('/name/')) {
  const encodedLabel = path.slice(6);
  try { profile = decodeURIComponent(encodedLabel); }
  catch { profile = encodedLabel; }
}
const views = {'/':['top','process','homeLinks'], '/verify':['verify'], '/pricing':['pricing'], '/ownership':['ownership'], '/faq':['faq'], '/register':['get'], '/explore':['directory'], '/ledger':['ledger'], '/docs':['docs'], '/about':['about']};
const visible = profile ? ['verify'] : views[path] || views['/'];
for (const id of ['top','process','get','verify','directory','ledger','docs','about','homeLinks','pricing','ownership','faq']) $(id).hidden = !visible.includes(id);
for (const link of document.querySelectorAll('.links a')) if (link.getAttribute('href') === path) link.setAttribute('aria-current','page');
if (path !== '/') document.title = (profile || document.querySelector('section:not([hidden]) h1,section:not([hidden]) h2')?.textContent || 'Registry') + ' · Namesmith';
function openProfile(name) {
  const label = name.trim().toLowerCase().split('.')[0];
  if (label) location.assign('/name/' + encodeURIComponent(label));
}
if (profile) {
  $('profileTools').hidden = false;
  $('share').onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); $('share').textContent = 'Link copied'; }
    catch { $('share').textContent = location.href; }
  };
  verify(profile);
}

function endpointValues() {
  const ends = {[$('proto').value]: $('url').value.trim()};
  for (const row of $('extra').children) ends[row.querySelector('select').value] = row.querySelector('input').value.trim();
  return ends;
}
const protocols = ['web','mcp','a2a'];
function syncProtocols() {
  const selects = [$('proto'), ...$('extra').querySelectorAll('select')];
  for (const sel of selects) for (const option of sel.options) option.disabled = selects.some(other => other !== sel && other.value === option.value);
  $('add').disabled = selects.length >= protocols.length;
}
$('add').onclick = () => {
  const row = document.createElement('div');
  row.className = 'field row';
  row.innerHTML = '<select aria-label="Additional protocol"><option>web</option><option>mcp</option><option>a2a</option></select><input aria-label="Additional HTTPS endpoint" type="url" placeholder="https://"><button type="button" aria-label="Remove endpoint">Remove</button>';
  row.querySelector('select').value = protocols.find(p => !(p in endpointValues()));
  $('extra').append(row);
  row.querySelector('button').onclick = () => {row.remove(); formChanged();};
  formChanged();
  row.querySelector('input').focus();
};
let step = 1;
function showStep(value) {
  step = value;
  $('progress').textContent = value === 1 ? 'Step 1 of 4 · Name' : 'Step 2 of 4 · Agent details';
  const fields = $('form').querySelectorAll(':scope > .field');
  fields.forEach((field,i) => field.hidden = i === 0 ? value !== 1 : value === 1);
  for (const id of ['extra','add','back','checkBtn']) $(id).hidden = value === 1;
  $('next').hidden = value !== 1;
  $('result').replaceChildren();
  $('result').className = 'result';
}
function formChanged() {
  $('result').replaceChildren();
  $('result').className = 'result';
  $('pv-status').textContent = 'preview';
  showStep(step);
  syncProtocols();
  preview();
  $('pv-url').textContent = Object.entries(endpointValues()).map(([key,url]) => key + ' · ' + (url || 'https://…')).join('\n');
}
$('next').onclick = () => {
  if (!LABEL.test($('label').value)) { $('label-err').textContent = 'Enter a valid 3–32 character name.'; $('label').focus(); return; }
  showStep(2); $('desc').focus();
};
$('back').onclick = () => {showStep(1); $('label').focus();};
$('form').addEventListener('input',formChanged);
$('form').addEventListener('submit', e => {
  if (step === 1) { e.preventDefault(); e.stopImmediatePropagation(); $('next').click(); return; }
  $('progress').textContent = 'Step 3 of 4 · Review';
}, true);
$('label').value = new URLSearchParams(location.search).get('label') || '';
showStep(1); preview();

const cache = new Map();
async function records(name) {
  if (!cache.has(name)) cache.set(name, fetch('/api/name/'+encodeURIComponent(name.split('.')[0])).then(async r => {
    if (!r.ok) throw Error('Profile unavailable');
    const data = await r.json();
    if (data.error) throw Error(data.error);
    return data.records || {};
  }).catch(err => {cache.delete(name); throw err;}));
  return cache.get(name);
}
let observer;
function directory() {
  observer?.disconnect();
  const query = $('query').value.toLowerCase();
  const protocol = $('protocol').value;
  let names = [...new Set(S.names)].filter(n => n.toLowerCase().includes(query));
  if ($('sort').selectedIndex === 1) names.reverse();
  if ($('sort').selectedIndex === 2) names.sort();
  const dir = $('dir');
  dir.replaceChildren();
  const empty = () => dir.innerHTML = '<p class="empty">No matching names.</p>';
  if (!names.length) {empty(); return;}
  async function enrich(card) {
    try {
      const rec = await records(card.dataset.agent);
      if (!card.isConnected) return;
      if (protocol !== 'All' && !rec['agent-endpoint['+protocol+']']) {card.remove(); if (!dir.children.length) empty(); return;}
      card.querySelector('small').textContent = rec['agent-context'] || 'Open ENS profile';
    } catch {card.querySelector('small').textContent = 'Records unavailable · Open profile';}
  }
  observer = new IntersectionObserver(entries => entries.filter(e=>e.isIntersecting).forEach(e=>{observer.unobserve(e.target); enrich(e.target);}));
  for (const name of names) {
    const card = document.createElement('a');
    card.className='dcard'; card.dataset.agent=name; card.href='/name/'+encodeURIComponent(name.split('.')[0]);
    card.innerHTML=avatar(name)+'<strong>'+esc(name)+'</strong><small>Read ENS records</small>';
    dir.append(card);
    if (protocol === 'All') observer.observe(card); else enrich(card);
  }
}
for (const id of ['query','sort','protocol']) $(id).oninput = directory;
function ledger() {
  renderEntries(S.entries.filter(e => $('kind').value==='All' || e.kind === $('kind').value));
  const days = new Map();
  for (const e of S.entries) {
    if (e.unit !== 'tinybar' || !['income','cost'].includes(e.kind) || !e.ts) continue;
    const day = e.ts.slice(0,10), sums = days.get(day) || {income:0,cost:0};
    sums[e.kind] += Number(e.amount); days.set(day,sums);
  }
  const max = Math.max(1,...[...days.values()].flatMap(v=>Object.values(v)));
  $('chart').innerHTML = days.size ? [...days].sort(([a],[b])=>a.localeCompare(b)).map(([day,v])=>'<div class="day"><b>'+esc(day)+'</b>'+['income','cost'].map(k=>'<div>'+k+' · '+hbar(v[k])+' HBAR<i class="'+k+'" style="width:'+100*v[k]/max+'%"></i></div>').join('')+'</div>').join('') : '<p class="empty">The chart starts with the first HBAR payment or cost.</p>';
  $('ledgerStats').replaceChildren(document.querySelector('.stats').cloneNode(true));
  $('ledgerStats').querySelectorAll('[id]').forEach(n=>n.removeAttribute('id'));
}
$('kind').onchange = ledger;
function updateViews() {
  if (path === '/pricing') $('currentQuote').textContent = hbar(S.price) + ' HBAR';
  if (path === '/explore') directory();
  if (path === '/ledger') ledger();
  if (profile) {
    const events = S.entries.filter(e=>e.name===profile+'.'+S.parent);
    $('related').innerHTML='<h3>Related ledger entries</h3>'+(events.length ? events.map(e=>'<p>'+esc(e.item)+' · '+esc(e.ts)+' '+(e.ensTxs||[]).map(h=>'<a href="https://sepolia.etherscan.io/tx/'+encodeURIComponent(h)+'">ENS transaction ↗</a>').join(' ')+'</p>').join('') : '<p>No ledger entries for this name.</p>');
  }
}
$('notice').textContent='Loading testnet data…';
loadStats();
setInterval(loadStats,15000);
