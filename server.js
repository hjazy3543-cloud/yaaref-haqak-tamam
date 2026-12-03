// يعرف حقك تمام - zero-dependency Node server (Node 18+)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const E = (k, d = '') => process.env[k] || d;
const DB = path.join(process.env.DATA_DIR || __dirname, 'data.json');
const PUB = path.join(__dirname, 'public');
let db = { complaints: {} };
try { db = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch {}
const save = () => fs.writeFileSync(DB, JSON.stringify(db));

const SYSTEM = `أنت "يعرف حقك تمام"، مساعد قانوني ذكي للمستخدمين في مصر. أجب بالعربية البسيطة (يفضل بلهجة مبسطة مفهومة) عن الأسئلة القانونية: حقوق العمال والمستأجرين والمستهلكين، الأحوال الشخصية، المرور، العقود، الشرطة والنيابة وغيرها.
القواعد: اشرح الحق والخطوات العملية والجهة المختصة (نيابة، شرطة، جهاز حماية المستهلك، مكتب العمل...) والمستندات المطلوبة. لا تذكر مواعيد أو مدداً أو مبالغ أو أرقام مواد محددة إلا لو كنت متأكداً تماماً؛ وإلا قل "فيه مدة قانونية محددة، اسأل مكتب العمل أو محامياً عنها". لا تكتب أي رموز تنسيق مثل ** أو ## أو *. استخدم أسطراً قصيرة وترقيماً بالأرقام العادية (1. 2. 3.). في الآخر ذكّر باختصار أن هذه معلومات عامة وليست بديلاً عن محامٍ في القضايا المهمة. إن لم يكن السؤال قانونياً فاعتذر بلطف ووجّه المستخدم لسؤال قانوني.`;

function clean(t) {
  return String(t || '').replace(/```[\s\S]*?```/g, m => m.replace(/```\w*/g, '')).replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1').replace(/^\s*[*•-]\s+/gm, '- ')
    .replace(/\*/g, '').replace(/#+/g, '').replace(/`/g, '').replace(/\n{3,}/g, '\n\n').trim();
}
const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function ai(history, question) {
  const key = E('GEMINI_API_KEY');
  if (!key) throw Object.assign(new Error('AI not configured'), { code: 503 });
  const model = E('GEMINI_MODEL', 'gemini-3.5-flash-lite');
  const contents = [...(history || []).slice(-8).map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: String(m.text).slice(0, 4000) }] })),
    { role: 'user', parts: [{ text: String(question).slice(0, 4000) }] }];
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents, generationConfig: { temperature: 0.4 } })
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || 'AI error');
  return clean((j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join(''));
}

async function sendMail({ subject, html, attachments }) {
  const key = E('RESEND_API_KEY');
  if (!key) return { skipped: true };
  const body = { from: E('MAIL_FROM', 'onboarding@resend.dev'), to: [E('MAIL_TO')], subject, html, attachments };
  if (E('REPLY_TO')) body.reply_to = E('REPLY_TO');
  const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('mail failed: ' + (await r.text()).slice(0, 200));
  return { sent: true };
}

function body(req, limit = 25e6) {
  return new Promise((res, rej) => { let n = 0; const c = [];
    req.on('data', d => { n += d.length; if (n > limit) { rej(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); } else c.push(d); });
    req.on('end', () => { try { res(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch { rej(Object.assign(new Error('bad json'), { code: 400 })); } }); });
}
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
const pub = c => ({ id: c.id, status: c.status, createdAt: c.createdAt, replies: c.replies });
const adminOk = u => E('ADMIN_TOKEN') && u.searchParams.get('token') === E('ADMIN_TOKEN');
const newId = () => 'EM-' + crypto.randomBytes(3).toString('hex').toUpperCase();
const rate = {}; const limited = (ip, k, max) => { const t = Date.now(), a = (rate[ip + k] = (rate[ip + k] || []).filter(x => t - x < 6e4)); a.push(t); return a.length > max; };

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const ip = req.socket.remoteAddress;
  try {
    if (req.method === 'POST' && u.pathname === '/api/ask') {
      if (limited(ip, 'ask', 12)) return send(res, 429, { error: 'كتير أوي، استنى شوية وجرب تاني.' });
      const { question, history } = await body(req, 2e5);
      if (!question || !String(question).trim()) return send(res, 400, { error: 'اكتب سؤالك الأول.' });
      try { return send(res, 200, { answer: await ai(history, question) }); }
      catch (e) { return send(res, e.code || 502, { error: e.code === 503 ? 'خدمة الذكاء الاصطناعي لسه مش متفعلة.' : 'حصلت مشكلة في الرد، جرب تاني.' }); }
    }
    if (req.method === 'POST' && u.pathname === '/api/complaint') {
      if (limited(ip, 'c', 4)) return send(res, 429, { error: 'كتير أوي، استنى شوية.' });
      const b = await body(req);
      const text = String(b.text || '').trim(), name = String(b.name || '').trim().slice(0, 100), contact = String(b.contact || '').trim().slice(0, 100);
      if (!text && !b.audio) return send(res, 400, { error: 'اكتب الشكوى أو سجلها بالصوت.' });
      const files = [];
      if (b.audio?.data) files.push({ filename: 'voice.' + (String(b.audio.type).includes('mp4') ? 'm4a' : 'webm'), content: b.audio.data });
      (b.files || []).slice(0, 5).forEach((f, i) => f?.data && files.push({ filename: String(f.name || 'file' + i).replace(/[^\w.\-\u0600-\u06FF]/g, '_').slice(0, 80), content: f.data }));
      const c = { id: newId(), name, contact, text, status: 'تم الاستلام', createdAt: new Date().toISOString(), replies: [], hasAudio: !!b.audio, fileCount: files.length - (b.audio ? 1 : 0) };
      db.complaints[c.id] = c; save();
      const html = `<div dir="rtl" style="font-family:Tahoma,Arial;line-height:1.9"><h2>شكوى جديدة - إحنا معاك</h2><p><b>رقم المتابعة:</b> ${c.id}</p><p><b>الاسم:</b> ${esc(name) || '-'}<br><b>وسيلة التواصل:</b> ${esc(contact) || '-'}</p><p><b>نوع الشكوى:</b> ${b.audio ? 'صوتية' : 'كتابية'}${text ? '' : ''}</p><p style="white-space:pre-wrap">${esc(text) || '(مسجلة بالصوت، المرفق voice)'}</p><p>المرفقات: ${files.length}</p><hr><p>للرد على صاحب الشكوى: اعمل Reply على الإيميل ده وسيب رقم المتابعة ${c.id} في العنوان، والرد هيظهر له في الموقع.</p></div>`;
      try { await sendMail({ subject: `[شكوى ${c.id}] ${text.slice(0, 50) || 'شكوى صوتية'}`, html, attachments: files }); }
      catch (e) { console.error(e.message); return send(res, 502, { error: 'الشكوى اتسجلت برقم ' + c.id + ' بس الإيميل ما اتبعتش. احتفظ بالرقم.', id: c.id }); }
      return send(res, 200, { id: c.id });
    }
    if (req.method === 'POST' && u.pathname === '/api/status') {
      const { ids } = await body(req, 1e5);
      return send(res, 200, { complaints: (ids || []).slice(0, 30).map(i => db.complaints[String(i).toUpperCase()]).filter(Boolean).map(pub) });
    }
    // Resend inbound webhook: reply email -> reply on the complaint
    if (req.method === 'POST' && u.pathname === '/api/inbound') {
      if (E('INBOUND_SECRET') && u.searchParams.get('secret') !== E('INBOUND_SECRET')) return send(res, 401, { error: 'no' });
      const b = await body(req, 5e6); const d = b.data || b;
      const m = /EM-[0-9A-F]{6}/i.exec((d.subject || '') + ' ' + (d.text || ''));
      const c = m && db.complaints[m[0].toUpperCase()];
      if (!c) return send(res, 200, { ignored: true });
      let txt = d.text;
      if (!txt && d.email_id && E('RESEND_API_KEY')) { try { const r = await fetch('https://api.resend.com/emails/receiving/' + d.email_id, { headers: { Authorization: 'Bearer ' + E('RESEND_API_KEY') } }); txt = (await r.json()).text; } catch {} }
      txt = String(txt || '').split(/\n(?:On .* wrote:|في .* كتب|-----Original|From:)/)[0].replace(/^>.*$/gm, '').trim();
      if (txt) { c.replies.push({ at: new Date().toISOString(), text: txt.slice(0, 4000) }); c.status = 'تم الرد'; save(); }
      return send(res, 200, { ok: true });
    }
    if (u.pathname === '/api/admin/list' && adminOk(u)) return send(res, 200, { complaints: Object.values(db.complaints).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
    if (req.method === 'POST' && u.pathname === '/api/admin/reply' && adminOk(u)) {
      const { id, text } = await body(req, 1e5); const c = db.complaints[id];
      if (!c || !String(text || '').trim()) return send(res, 400, { error: 'bad' });
      c.replies.push({ at: new Date().toISOString(), text: String(text).trim().slice(0, 4000) }); c.status = 'تم الرد'; save(); return send(res, 200, { ok: true });
    }
    if (u.pathname === '/admin') { res.writeHead(200, { 'Content-Type': MIME['.html'] }); return res.end(fs.readFileSync(path.join(PUB, 'admin.html'))); }
    // static
    let f = path.normalize(path.join(PUB, u.pathname === '/' ? 'index.html' : u.pathname));
    if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  } catch (e) { send(res, e.code || 500, { error: 'حصلت مشكلة، جرب تاني.' }); }
}).listen(PORT, () => console.log('running on', PORT));
