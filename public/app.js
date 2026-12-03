const $ = s => document.querySelector(s);
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem(k, JSON.stringify(v)) };
// tabs
document.querySelectorAll('.tab').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tab,.pane').forEach(x => x.classList.remove('on'));
  b.classList.add('on'); $('#' + b.dataset.tab).classList.add('on');
  if (b.dataset.tab === 'track') refreshTrack();
});
const clean = t => String(t || '').replace(/^\s{0,3}#{1,6}\s*/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/^\s*[*•]\s+/gm, '- ').replace(/[*#`]/g, '').trim();

// dictation
function dictate(btn, target) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  btn.onclick = () => {
    if (!SR) return alert('المتصفح ده مش بيدعم الكتابة بالصوت. جرب Chrome.');
    if (btn._r) { btn._r.stop(); return; }
    const r = new SR(); r.lang = 'ar-EG'; r.interimResults = false; r.continuous = true; btn._r = r; btn.classList.add('live');
    r.onresult = e => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) target.value += (target.value ? ' ' : '') + e.results[i][0].transcript; target.dispatchEvent(new Event('input')); };
    r.onend = r.onerror = () => { btn.classList.remove('live'); btn._r = null; };
    r.start();
  };
}
dictate($('#micQ'), $('#q')); dictate($('#micC'), $('#cText'));

// chat (stored on this device only)
let hist = LS.get('chat', []);
const chat = $('#chat');
const SUGG = ['صاحب العمل مش عايز يدّيني مستحقاتي', 'المؤجر عايز يطردني من الشقة', 'اشتريت منتج معيب والمحل رفض يرجعه', 'إزاي أعمل محضر في القسم؟'];
function render() {
  chat.innerHTML = hist.length ? '' : '<div class="empty"><b>اسأل وإحنا نعرّفك حقك</b>اكتب مشكلتك بأي طريقة والمساعد هيشرحلك حقك والخطوات.</div>';
  hist.forEach(m => { const d = document.createElement('div'); d.className = 'b ' + (m.role === 'user' ? 'u' : 'a') + (m.err ? ' err' : ''); d.textContent = m.text; chat.appendChild(d); });
  $('#chips').style.display = hist.length ? 'none' : 'flex';
  chat.scrollTop = chat.scrollHeight;
}
$('#chips').innerHTML = SUGG.map(s => `<button type="button">${s}</button>`).join('');
$('#chips').onclick = e => { if (e.target.tagName === 'BUTTON') { $('#q').value = e.target.textContent; $('#askForm').requestSubmit(); } };
$('#clearChat').onclick = () => { hist = []; LS.set('chat', hist); render(); };
$('#q').addEventListener('input', e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 140) + 'px'; });
$('#q').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#askForm').requestSubmit(); } });
$('#askForm').onsubmit = async e => {
  e.preventDefault(); const q = $('#q').value.trim(); if (!q) return;
  $('#q').value = ''; $('#q').style.height = 'auto';
  const prior = hist.filter(m => !m.err).slice(-8);
  hist.push({ role: 'user', text: q }); render();
  const w = document.createElement('div'); w.className = 'b a'; w.innerHTML = '<span class="dots"><span></span><span></span><span></span></span>'; chat.appendChild(w); chat.scrollTop = chat.scrollHeight;
  const btn = $('#askForm .send'); btn.disabled = true;
  try {
    const r = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: q, history: prior }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error);
    hist.push({ role: 'model', text: clean(j.answer) });
  } catch (err) { hist.push({ role: 'model', text: err.message || 'حصلت مشكلة، جرب تاني.', err: 1 }); }
  btn.disabled = false; LS.set('chat', hist.slice(-60)); render();
};
render();

// voice recording
let rec, chunks = [], audio = null, timer;
$('#recBtn').onclick = async () => {
  if (rec && rec.state === 'recording') { rec.stop(); return; }
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    rec = new MediaRecorder(s); chunks = [];
    rec.ondataavailable = e => chunks.push(e.data);
    rec.onstop = () => { s.getTracks().forEach(t => t.stop()); clearInterval(timer);
      const blob = new Blob(chunks, { type: rec.mimeType }); audio = blob;
      $('#recAudio').src = URL.createObjectURL(blob); $('#recAudio').hidden = false; $('#recDel').hidden = false;
      $('#recBtn').textContent = 'سجّل تاني'; $('#recState').textContent = 'تم التسجيل'; };
    rec.start(); let sec = 0; $('#recBtn').textContent = 'إيقاف التسجيل';
    timer = setInterval(() => { sec++; $('#recState').textContent = 'بيسجل... ' + sec + ' ث'; if (sec >= 180) rec.stop(); }, 1000);
  } catch { $('#recState').textContent = 'مقدرتش أفتح المايك. اسمح للموقع بالوصول للمايك.'; }
};
$('#recDel').onclick = () => { audio = null; $('#recAudio').hidden = true; $('#recDel').hidden = true; $('#recState').textContent = ''; $('#recBtn').textContent = 'سجّل شكواك بالصوت'; };

// files
let files = [];
$('#cFiles').onchange = e => {
  const msg = $('#cMsg'); msg.hidden = true;
  for (const f of e.target.files) { if (f.size > 5e6) { show('"' + f.name + '" أكبر من 5 ميجا.', 1); continue; } if (files.length < 5) files.push(f); }
  e.target.value = ''; listFiles();
};
function listFiles() { $('#fileList').innerHTML = files.map((f, i) => `<li><span>${f.name.replace(/[<>&]/g, '')}</span><button type="button" class="link" data-i="${i}">حذف</button></li>`).join(''); }
$('#fileList').onclick = e => { if (e.target.dataset.i) { files.splice(+e.target.dataset.i, 1); listFiles(); } };
const b64 = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(b); });
function show(t, err) { const m = $('#cMsg'); m.textContent = t; m.className = 'msg' + (err ? ' err' : ''); m.hidden = false; }

$('#cForm').onsubmit = async e => {
  e.preventDefault(); const text = $('#cText').value.trim();
  if (!text && !audio) return show('اكتب الشكوى أو سجلها بالصوت.', 1);
  const btn = $('#cSend'); btn.disabled = true; btn.textContent = 'بيتبعت...';
  try {
    const payload = { name: $('#cName').value, contact: $('#cContact').value, text,
      audio: audio ? { type: audio.type, data: await b64(audio) } : null,
      files: await Promise.all(files.map(async f => ({ name: f.name, data: await b64(f) }))) };
    const r = await fetch('/api/complaint', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const j = await r.json();
    if (j.id) { const ids = LS.get('cids', []); ids.unshift(j.id); LS.set('cids', ids); }
    if (!r.ok) throw new Error(j.error);
    show('تم إرسال شكواك. رقم المتابعة: ' + j.id + '. تقدر تتابع الرد من تبويب "متابعة شكواي".');
    $('#cForm').reset(); files = []; listFiles(); $('#recDel').onclick();
  } catch (err) { show(err.message || 'حصلت مشكلة، جرب تاني.', 1); }
  btn.disabled = false; btn.textContent = 'إرسال الشكوى';
};

// tracking
const fmt = d => new Date(d).toLocaleString('ar-EG');
async function refreshTrack(extra) {
  const ids = [...new Set([...(extra ? [extra] : []), ...LS.get('cids', [])])];
  if (extra && !LS.get('cids', []).includes(extra)) { }
  const box = $('#tList'); if (!ids.length) { box.innerHTML = '<p class="muted">مفيش شكاوى محفوظة على جهازك. اكتب رقم المتابعة فوق.</p>'; return; }
  const r = await fetch('/api/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
  const { complaints } = await r.json();
  if (extra && complaints.find(c => c.id === extra.toUpperCase())) { const l = LS.get('cids', []); if (!l.includes(extra.toUpperCase())) LS.set('cids', [extra.toUpperCase(), ...l]); }
  box.innerHTML = complaints.length ? complaints.map(c => `<div class="t"><h3>${c.id}</h3><span class="tag ${c.replies.length ? 'ok' : ''}">${c.status}</span> <small class="muted">${fmt(c.createdAt)}</small>${c.replies.map(p => `<div class="rp"><small>${fmt(p.at)}</small>${p.text.replace(/[<>&]/g, x => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[x]))}</div>`).join('') || '<p class="muted">لسه مفيش رد. هنرد عليك هنا.</p>'}</div>`).join('') : '<p class="muted">مفيش شكوى بالرقم ده.</p>';
}
$('#tForm').onsubmit = e => { e.preventDefault(); const v = $('#tId').value.trim().toUpperCase(); if (v) refreshTrack(v); };
