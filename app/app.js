(() => {
const sb = supabase.createClient(MUHLA_CONFIG.url, MUHLA_CONFIG.key);
const I = window.MUHLA_I18N;
const $ = id => document.getElementById(id);
const app = $("app");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const S = { lang: localStorage.getItem("muhla.lang") || "en", tab: "dash", user: null, company: null, emp: [], docs: [], leave: [], ren: [], authMode: "in" };
const t = k => I[S.lang][k] ?? I.en[k] ?? k;
const DOCS = Object.keys(I.en.docTypes);
const SAMPLE = "Sample: ";

// Dates are handled as local calendar days.
const today = () => { const d = new Date(); d.setHours(0,0,0,0); return d; };
const parse = s => { const [y,m,d] = s.split("-").map(Number); return new Date(y, m-1, d); };
const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const daysTo = s => Math.round((parse(s) - today()) / 864e5);
const spanDays = (a, b) => Math.round((parse(b) - parse(a)) / 864e5) + 1;

function badge(dateStr) {
  const n = daysTo(dateStr), L = I[S.lang];
  if (n < 0) return `<span class="tag t-r">${esc(L.dExpired(-n))}</span>`;
  if (n === 0) return `<span class="tag t-r">${esc(L.dToday)}</span>`;
  if (n <= 7) return `<span class="tag t-r">${esc(L.dIn(n))}</span>`;
  if (n <= 60) return `<span class="tag t-a">${esc(L.dIn(n))}</span>`;
  return `<span class="tag t-g">${esc(L.dOk)}</span>`;
}
function toast(msg) { const el = $("toast"); el.textContent = msg; el.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove("on"), 2200); }
function fail(e) { console.error(e); toast(e?.message || String(e)); }
const docName = d => I[S.lang].docTypes[d.doc_type] + (d.label ? ` · ${d.label}` : "");
const empName = id => { const e = S.emp.find(x => x.id === id); return e ? e.full_name : t("company"); };

function chrome() {
  document.documentElement.lang = S.lang;
  document.documentElement.dir = S.lang === "ar" ? "rtl" : "ltr";
  $("langBtn").textContent = S.lang === "ar" ? "English" : "عربي";
  $("outBtn").textContent = t("signOut");
  $("outBtn").hidden = !S.user;
  $("coName").textContent = S.company?.name || "";
}

// ---------- Auth ----------
function viewAuth(msg = "") {
  const up = S.authMode === "up";
  app.innerHTML = `<div class="card narrow">
    <h1>${esc(t("authTitle"))}</h1><p class="muted">${esc(t("authSub"))}</p>
    <form id="authF">
      <label for="aEmail">${esc(t("email"))}</label><input id="aEmail" type="email" autocomplete="email" required>
      <label for="aPass">${esc(t("password"))}</label><input id="aPass" type="password" minlength="8" autocomplete="${up ? "new-password" : "current-password"}" required>
      <p class="err" id="aErr">${esc(msg)}</p>
      <button class="btn" type="submit">${esc(up ? t("signUp") : t("signIn"))}</button>
    </form>
    <button class="link" id="aSwitch" type="button">${esc(up ? t("haveAcct") : t("noAcct"))}</button>
  </div>`;
  $("aSwitch").onclick = () => { S.authMode = up ? "in" : "up"; viewAuth(); };
  $("authF").onsubmit = async e => {
    e.preventDefault();
    const email = $("aEmail").value.trim(), password = $("aPass").value;
    $("aErr").textContent = "";
    if (up) {
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) return ($("aErr").textContent = error.message);
      if (!data.session) {
        // New accounts are confirmed on creation, so sign straight in.
        const r = await sb.auth.signInWithPassword({ email, password });
        if (r.error) { S.authMode = "in"; return viewAuth(t("checkEmail")); }
      }
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) return ($("aErr").textContent = error.message);
    }
  };
}

// ---------- Company ----------
async function loadCompany() {
  const { data, error } = await sb.from("companies").select("*").order("created_at").limit(1);
  if (error) throw error;
  S.company = data[0] || null;
}
function viewNewCompany() {
  app.innerHTML = `<div class="card narrow"><h1>${esc(t("newCo"))}</h1>
    <form id="coF"><label for="coN">${esc(t("coNameL"))}</label><input id="coN" required maxlength="200">
    <p class="err" id="coErr"></p><button class="btn" type="submit">${esc(t("create"))}</button></form></div>`;
  $("coF").onsubmit = async e => {
    e.preventDefault();
    const { error } = await sb.rpc("create_company", { company_name: $("coN").value });
    if (error) return ($("coErr").textContent = error.message);
    await boot();
  };
}

async function loadAll() {
  const cid = S.company.id;
  const [e, d, l, rn] = await Promise.all([
    sb.from("employees").select("*").eq("company_id", cid).order("full_name"),
    sb.from("documents").select("*").eq("company_id", cid).order("expires_on"),
    sb.from("leave_requests").select("*").eq("company_id", cid).order("start_date", { ascending: false }),
    sb.from("renewal_requests").select("id, document_id, status").eq("company_id", cid)
  ]);
  for (const r of [e, d, l, rn]) if (r.error) throw r.error;
  S.emp = e.data; S.docs = d.data; S.leave = l.data; S.ren = rn.data;
}

// ---------- Main view ----------
const TABS = [["dash","tDash"],["staff","tStaff"],["docs","tDocs"],["leave","tLeave"],["import","tImport"],["settings","tSettings"]];
function viewMain() {
  app.innerHTML = `<nav class="tabs" role="tablist">${TABS.map(([k,l]) => `<button role="tab" type="button" data-tab="${k}" aria-selected="${S.tab===k}">${esc(t(l))}</button>`).join("")}</nav><div id="pane"></div>`;
  app.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { S.tab = b.dataset.tab; viewMain(); });
  ({ dash: paneDash, staff: paneStaff, docs: paneDocs, leave: paneLeave, import: paneImport, settings: paneSettings })[S.tab]();
}
const activeDocs = () => S.docs.filter(d => !d.employee_id || S.emp.find(e => e.id === d.employee_id)?.active !== false);

function docRows(list) {
  return list.map(d => `<tr><td>${esc(empName(d.employee_id))}</td><td>${esc(docName(d))}</td><td class="hide-s">${esc(d.expires_on)}</td><td>${badge(d.expires_on)}</td>
    <td>${S.ren.some(r => r.document_id === d.id && (r.status === "new" || r.status === "in_progress")) ? `<span class="tag t-m">${esc(t("renewReq"))}</span>` : `<button class="btn sm" type="button" data-renew="${esc(d.id)}">${esc(t("renew"))}</button>`}
    <button class="link" type="button" data-deldoc="${esc(d.id)}">${esc(t("del"))}</button></td></tr>`).join("");
}
function bindRenew(root) {
  root.querySelectorAll("[data-renew]").forEach(b => b.onclick = () => openRenew(b.dataset.renew));
}
function openRenew(docId) {
  const d = S.docs.find(x => x.id === docId); if (!d) return;
  let dlg = $("renewDlg"); if (dlg) dlg.remove();
  dlg = document.createElement("dialog"); dlg.id = "renewDlg";
  dlg.innerHTML = `<form method="dialog" id="rnF"><h2>${esc(t("renewTitle"))}</h2>
    <p><b>${esc(empName(d.employee_id))}</b> · ${esc(docName(d))} · ${esc(d.expires_on)}</p>
    <p class="muted">${esc(t("renewHelp"))}</p>
    <label for="rnP">${esc(t("renewPhone"))}</label><input id="rnP" inputmode="tel" maxlength="40" required>
    <label for="rnN">${esc(t("renewNote"))}</label><input id="rnN" maxlength="500">
    <p class="err" id="rnErr"></p>
    <div class="row"><button class="btn" type="submit" value="send">${esc(t("renewSend"))}</button><button class="btn sec" type="button" id="rnC">${esc(t("cancel"))}</button></div></form>`;
  document.body.appendChild(dlg);
  $("rnC").onclick = () => dlg.close();
  $("rnF").onsubmit = async ev => {
    ev.preventDefault();
    const { data, error } = await sb.from("renewal_requests").insert({ company_id: S.company.id, document_id: d.id, contact_phone: $("rnP").value.trim(), note: $("rnN").value.trim() || null }).select("id, document_id, status").single();
    if (error) return ($("rnErr").textContent = error.message);
    S.ren.push(data); dlg.close(); toast(t("renewSent")); viewMain();
  };
  dlg.showModal();
}
function bindDocDeletes(root) {
  bindRenew(root);
  root.querySelectorAll("[data-deldoc]").forEach(b => b.onclick = async () => {
    if (!confirm(t("confirmDel"))) return;
    const { error } = await sb.from("documents").delete().eq("id", b.dataset.deldoc);
    if (error) return fail(error);
    S.docs = S.docs.filter(d => d.id !== b.dataset.deldoc); toast(t("deleted")); viewMain();
  });
}
const docTable = list => `<div class="scroll"><table><thead><tr><th>${esc(t("owner"))}</th><th>${esc(t("doc"))}</th><th class="hide-s">${esc(t("expires"))}</th><th>${esc(t("status"))}</th><th></th></tr></thead><tbody>${docRows(list)}</tbody></table></div>`;

function paneDash() {
  const ds = activeDocs().map(d => ({ ...d, n: daysTo(d.expires_on) }));
  const c = { r: ds.filter(d => d.n <= 7).length, a30: ds.filter(d => d.n > 7 && d.n <= 30).length, a60: ds.filter(d => d.n > 30 && d.n <= 60).length, g: ds.filter(d => d.n > 60).length };
  const soon = ds.filter(d => d.n <= 60).sort((a,b) => a.n - b.n);
  $("pane").innerHTML = `<div class="stats">
    <div class="stat r"><b>${c.r}</b><span>${esc(t("sExp"))}</span></div>
    <div class="stat a"><b>${c.a30}</b><span>${esc(t("s30"))}</span></div>
    <div class="stat a"><b>${c.a60}</b><span>${esc(t("s60"))}</span></div>
    <div class="stat g"><b>${c.g}</b><span>${esc(t("sOk"))}</span></div></div>
    <div class="card"><h2>${esc(t("upcoming"))}</h2>${soon.length ? docTable(soon) : `<p class="muted">${esc(t("nothingSoon"))}</p>`}</div>
    ${S.emp.some(e => e.full_name.startsWith(SAMPLE)) ? `<p><button class="link" type="button" id="smpRm">${esc(t("sampleRemove"))}</button></p>`
      : S.emp.length === 0 ? `<div class="card"><h2>${esc(t("sampleTitle"))}</h2><p class="muted">${esc(t("sampleHelp"))}</p><button class="btn sec" type="button" id="smpAdd">${esc(t("sampleAdd"))}</button></div>` : ""}`;
  bindDocDeletes($("pane"));
  const add = $("smpAdd"), rm = $("smpRm");
  if (add) add.onclick = async () => {
    add.disabled = true;
    try {
      const people = [["Rashid Khan","Driver","qid",-4],["Maria Santos","Accountant","visa",6],["Omar Haddad","Sales","passport",25],["Priya Nair","Admin","health_card",48],["Samuel Okoro","Technician","qid",200]];
      const { data: es, error } = await sb.from("employees").insert(people.map(p => ({ company_id: S.company.id, full_name: SAMPLE + p[0], job_title: p[1] }))).select();
      if (error) throw error;
      const plus = n => { const x = today(); x.setDate(x.getDate() + n); return ymd(x); };
      const docs = es.map(e => { const p = people.find(q => SAMPLE + q[0] === e.full_name); return { company_id: S.company.id, employee_id: e.id, doc_type: p[2], expires_on: plus(p[3]) }; });
      docs.push({ company_id: S.company.id, employee_id: null, doc_type: "company_cr", expires_on: plus(38) });
      const r = await sb.from("documents").insert(docs); if (r.error) throw r.error;
      await loadAll(); toast(t("sampleDone")); viewMain();
    } catch (e) { fail(e); add.disabled = false; }
  };
  if (rm) rm.onclick = async () => {
    const ids = S.emp.filter(e => e.full_name.startsWith(SAMPLE)).map(e => e.id);
    const { error } = await sb.from("employees").delete().in("id", ids);
    if (error) return fail(error);
    await sb.from("documents").delete().eq("company_id", S.company.id).is("employee_id", null).eq("doc_type", "company_cr").is("notes", null);
    await loadAll(); toast(t("sampleGone")); viewMain();
  };
}

const docTypeOptions = (only) => (only || DOCS).map(k => `<option value="${k}">${esc(I[S.lang].docTypes[k])}</option>`).join("");
const empOptions = () => `<option value="">${esc(t("company"))}</option>` + S.emp.filter(e => e.active).map(e => `<option value="${esc(e.id)}">${esc(e.full_name)}</option>`).join("");

function paneStaff() {
  $("pane").innerHTML = `<div class="card"><h2>${esc(t("addStaff"))}</h2><form id="eF" class="row">
      <div><label for="eN">${esc(t("name"))}</label><input id="eN" required maxlength="200"></div>
      <div><label for="eJ">${esc(t("job"))}</label><input id="eJ" maxlength="200"></div>
      <div><label for="eP">${esc(t("phone"))}</label><input id="eP" inputmode="tel" maxlength="40"></div>
      <div><label for="eD">${esc(t("joined"))}</label><input id="eD" type="date"></div>
      <div><label for="eL">${esc(t("leaveDays"))}</label><input id="eL" type="number" min="0" max="365" value="21"></div>
      <button class="btn" type="submit">${esc(t("add"))}</button></form></div>
    <div class="card"><h2>${esc(t("staffList"))}</h2>${S.emp.length ? `<div class="scroll"><table><thead><tr><th>${esc(t("name"))}</th><th class="hide-s">${esc(t("job"))}</th><th>${esc(t("doc"))}</th><th>${esc(t("balance"))}</th><th></th></tr></thead><tbody>
      ${S.emp.map(e => { const ds = S.docs.filter(d => d.employee_id === e.id); const next = ds[0];
        return `<tr><td>${esc(e.full_name)}${e.active ? "" : ` <span class="tag t-m">${esc(t("inactive"))}</span>`}</td><td class="hide-s">${esc(e.job_title)}</td>
        <td>${next ? `${esc(docName(next))} ${badge(next.expires_on)}` : "—"}</td><td>${leaveLeft(e)}</td>
        <td><button class="link" type="button" data-act="${esc(e.id)}">${esc(e.active ? t("markLeft") : t("markBack"))}</button></td></tr>`; }).join("")}
      </tbody></table></div>` : `<p class="muted">${esc(t("noStaff"))}</p>`}</div>`;
  $("eF").onsubmit = async ev => {
    ev.preventDefault();
    const row = { company_id: S.company.id, full_name: $("eN").value.trim(), job_title: $("eJ").value.trim() || null, phone: $("eP").value.trim() || null, joined_on: $("eD").value || null, annual_leave_days: +$("eL").value || 0 };
    const { data, error } = await sb.from("employees").insert(row).select().single();
    if (error) return fail(error);
    S.emp.push(data); S.emp.sort((a,b) => a.full_name.localeCompare(b.full_name)); toast(t("added")); viewMain();
  };
  $("pane").querySelectorAll("[data-act]").forEach(b => b.onclick = async () => {
    const e = S.emp.find(x => x.id === b.dataset.act);
    const { error } = await sb.from("employees").update({ active: !e.active }).eq("id", e.id);
    if (error) return fail(error);
    e.active = !e.active; toast(t("saved")); viewMain();
  });
}

function leaveLeft(e) {
  const y = String(today().getFullYear());
  const used = S.leave.filter(l => l.employee_id === e.id && l.kind === "annual" && l.status === "approved" && l.start_date.startsWith(y)).reduce((s,l) => s + spanDays(l.start_date, l.end_date), 0);
  return esc(e.annual_leave_days - used);
}

function paneDocs() {
  $("pane").innerHTML = `<div class="card"><h2>${esc(t("addDoc"))}</h2><form id="dF" class="row">
      <div><label for="dO">${esc(t("owner"))}</label><select id="dO">${empOptions()}</select></div>
      <div><label for="dT">${esc(t("doc"))}</label><select id="dT">${docTypeOptions()}</select></div>
      <div><label for="dE">${esc(t("expires"))}</label><input id="dE" type="date" required></div>
      <div><label for="dN">${esc(t("notes"))}</label><input id="dN" maxlength="200"></div>
      <button class="btn" type="submit">${esc(t("add"))}</button></form></div>
    <div class="card"><h2>${esc(t("allDocs"))}</h2>${S.docs.length ? docTable(S.docs) : `<p class="muted">${esc(t("noDocs"))}</p>`}
    <p><button class="btn sec sm" type="button" id="expBtn">${esc(t("exportBtn"))}</button></p></div>`;
  $("dF").onsubmit = async ev => {
    ev.preventDefault();
    const row = { company_id: S.company.id, employee_id: $("dO").value || null, doc_type: $("dT").value, expires_on: $("dE").value, notes: $("dN").value.trim() || null };
    const { data, error } = await sb.from("documents").insert(row).select().single();
    if (error) return fail(error);
    S.docs.push(data); S.docs.sort((a,b) => a.expires_on.localeCompare(b.expires_on)); toast(t("added")); viewMain();
  };
  $("expBtn").onclick = async () => {
    const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = ["name,document,expires_on,notes", ...S.docs.map(d => [empName(d.employee_id), I.en.docTypes[d.doc_type], d.expires_on, d.notes].map(q).join(","))].join("\n");
    try { await navigator.clipboard.writeText(csv); toast(t("copied")); } catch (e) { fail(e); }
  };
  bindDocDeletes($("pane"));
}

function paneLeave() {
  const kinds = ["annual","sick","wfh","unpaid"];
  const active = S.emp.filter(e => e.active);
  $("pane").innerHTML = `<div class="card"><h2>${esc(t("addLeave"))}</h2>${active.length ? `<form id="lF" class="row">
      <div><label for="lE">${esc(t("name"))}</label><select id="lE">${active.map(e => `<option value="${esc(e.id)}">${esc(e.full_name)}</option>`).join("")}</select></div>
      <div><label for="lK">${esc(t("kind"))}</label><select id="lK">${kinds.map(k => `<option value="${k}">${esc(t(k))}</option>`).join("")}</select></div>
      <div><label for="lS">${esc(t("from"))}</label><input id="lS" type="date" required></div>
      <div><label for="lT">${esc(t("to"))}</label><input id="lT" type="date" required></div>
      <button class="btn" type="submit">${esc(t("add"))}</button></form><p class="err" id="lErr"></p>` : `<p class="muted">${esc(t("noStaff"))}</p>`}</div>
    <div class="card"><h2>${esc(t("leaveList"))}</h2>${S.leave.length ? `<div class="scroll"><table><thead><tr><th>${esc(t("name"))}</th><th>${esc(t("kind"))}</th><th>${esc(t("from"))}</th><th class="hide-s">${esc(t("to"))}</th><th>${esc(t("days"))}</th><th>${esc(t("status"))}</th><th></th></tr></thead><tbody>
      ${S.leave.map(l => `<tr><td>${esc(empName(l.employee_id))}</td><td>${esc(t(l.kind))}</td><td>${esc(l.start_date)}</td><td class="hide-s">${esc(l.end_date)}</td><td>${spanDays(l.start_date, l.end_date)}</td>
        <td><span class="tag ${l.status === "approved" ? "t-g" : l.status === "rejected" ? "t-r" : "t-a"}">${esc(t(l.status))}</span></td>
        <td>${l.status === "pending" ? `<button class="link" type="button" data-lv="${esc(l.id)}" data-st="approved">${esc(t("approve"))}</button> · <button class="link" type="button" data-lv="${esc(l.id)}" data-st="rejected">${esc(t("reject"))}</button>` : ""}</td></tr>`).join("")}
      </tbody></table></div>` : `<p class="muted">${esc(t("noLeave"))}</p>`}</div>`;
  const f = $("lF");
  if (f) f.onsubmit = async ev => {
    ev.preventDefault();
    if ($("lT").value < $("lS").value) return ($("lErr").textContent = t("badRange"));
    const row = { company_id: S.company.id, employee_id: $("lE").value, kind: $("lK").value, start_date: $("lS").value, end_date: $("lT").value };
    const { data, error } = await sb.from("leave_requests").insert(row).select().single();
    if (error) return fail(error);
    S.leave.unshift(data); toast(t("added")); viewMain();
  };
  $("pane").querySelectorAll("[data-lv]").forEach(b => b.onclick = async () => {
    const { error } = await sb.from("leave_requests").update({ status: b.dataset.st }).eq("id", b.dataset.lv);
    if (error) return fail(error);
    S.leave.find(l => l.id === b.dataset.lv).status = b.dataset.st; toast(t("saved")); viewMain();
  });
}

// Matches a pasted document type to a known one, in English or Arabic.
function matchType(s) {
  const v = String(s || "").trim().toLowerCase();
  for (const k of DOCS) if (k === v.replace(/\s+/g, "_") || I.en.docTypes[k].toLowerCase() === v || I.ar.docTypes[k] === s.trim()) return k;
  if (/qid|id card|resid|بطاقة/.test(v)) return "qid";
  if (/visa|تأشير/.test(v)) return "visa";
  if (/pass|جواز/.test(v)) return "passport";
  if (/health|صح/.test(v)) return "health_card";
  if (/driv|licen|رخص/.test(v)) return "driving_licence";
  return "other";
}
function normDate(s) {
  s = String(s || "").trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/); if (m) return `${m[1]}-${m[2].padStart(2,"0")}-${m[3].padStart(2,"0")}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); if (m) return `${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`; // day first, as in Qatar
  return null;
}
function paneImport() {
  $("pane").innerHTML = `<div class="card"><h2>${esc(t("importTitle"))}</h2><p class="muted">${esc(t("importHelp"))}</p>
    <textarea id="iT" placeholder="Maria Santos, Accountant, QID, 2027-03-14"></textarea>
    <p class="err" id="iErr"></p><button class="btn" type="button" id="iBtn">${esc(t("importBtn"))}</button></div>`;
  $("iBtn").onclick = async () => {
    const lines = $("iT").value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const rows = [], bad = [];
    lines.forEach((l, i) => {
      const p = l.split(/\t|,|;/).map(x => x.trim());
      const date = normDate(p[3]);
      if (!p[0] || !date) bad.push(i + 1); else rows.push({ name: p[0], job: p[1] || null, type: matchType(p[2]), date });
    });
    if (bad.length) return ($("iErr").textContent = `Rows ${bad.join(", ")}: name or date missing`);
    try {
      const byName = new Map(S.emp.map(e => [e.full_name.toLowerCase(), e]));
      const newOnes = [...new Map(rows.filter(r => !byName.has(r.name.toLowerCase())).map(r => [r.name.toLowerCase(), r])).values()]
        .map(r => ({ company_id: S.company.id, full_name: r.name, job_title: r.job }));
      if (newOnes.length) {
        const { data, error } = await sb.from("employees").insert(newOnes).select(); if (error) throw error;
        data.forEach(e => { S.emp.push(e); byName.set(e.full_name.toLowerCase(), e); });
      }
      const docs = rows.map(r => ({ company_id: S.company.id, employee_id: byName.get(r.name.toLowerCase()).id, doc_type: r.type, expires_on: r.date }));
      const { error } = await sb.from("documents").insert(docs); if (error) throw error;
      await loadAll(); toast(`${t("imported")}: ${docs.length}`); S.tab = "dash"; viewMain();
    } catch (e) { fail(e); }
  };
}

function paneSettings() {
  $("pane").innerHTML = `<div class="card"><h2>${esc(t("settings"))}</h2><form id="sF">
    <label for="sN">${esc(t("coNameL"))}</label><input id="sN" required maxlength="200" value="${esc(S.company.name)}">
    <label for="sE">${esc(t("remEmail"))}</label><input id="sE" type="email" value="${esc(S.company.reminder_email)}">
    <p></p><button class="btn" type="submit">${esc(t("save"))}</button></form></div>`;
  $("sF").onsubmit = async ev => {
    ev.preventDefault();
    const upd = { name: $("sN").value.trim(), reminder_email: $("sE").value.trim() || null };
    const { error } = await sb.from("companies").update(upd).eq("id", S.company.id);
    if (error) return fail(error);
    Object.assign(S.company, upd); chrome(); toast(t("saved"));
  };
}

// ---------- Boot ----------
async function boot() {
  chrome();
  const { data: { session } } = await sb.auth.getSession();
  S.user = session?.user || null;
  chrome();
  if (!S.user) return viewAuth();
  try {
    await loadCompany();
    chrome();
    if (!S.company) return viewNewCompany();
    await loadAll();
    viewMain();
  } catch (e) { fail(e); app.innerHTML = `<p class="pad err">${esc(e.message)}</p>`; }
}
$("langBtn").onclick = () => { S.lang = S.lang === "ar" ? "en" : "ar"; try { localStorage.setItem("muhla.lang", S.lang); } catch {} S.user ? (S.company ? viewMain() : viewNewCompany()) : viewAuth(); chrome(); };
$("outBtn").onclick = async () => { await sb.auth.signOut(); };
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN" || ev === "SIGNED_OUT") { S.company = null; boot(); } });
boot();
})();
