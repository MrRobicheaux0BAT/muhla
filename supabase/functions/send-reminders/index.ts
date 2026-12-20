// Daily expiry reminders for Muhla. Called once a day by pg_cron.
// Sends one digest email per company through Gmail SMTP (port 465).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import nodemailer from "npm:nodemailer@6.9.16";

const THRESHOLDS = [60, 30, 7, 0];
const OWNER = "ahmad@mrrobicheauxe.com";
const TYPES: Record<string, string> = {
  qid: "QID / البطاقة الشخصية", visa: "Visa / التأشيرة", passport: "Passport / جواز السفر",
  health_card: "Health card / البطاقة الصحية", driving_licence: "Driving licence / رخصة القيادة",
  company_cr: "Company CR / السجل التجاري", trade_licence: "Trade licence / الرخصة التجارية",
  computer_card: "Establishment card / بطاقة المنشأة", other: "Other / أخرى",
};
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

// Today's date in Qatar, as YYYY-MM-DD.
function qatarToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Qatar", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);

Deno.serve(async (req) => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  // Only the scheduled job knows this token; it lives in a table with no client access.
  const { data: tok } = await db.from("app_settings").select("value").eq("key", "cron_token").single();
  if (!tok || req.headers.get("x-muhla-cron") !== tok.value) return new Response("forbidden", { status: 403 });

  const user = Deno.env.get("GMAIL_USER") ?? "ahmad@mrrobicheauxe.com", pass = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!user || !pass) return Response.json({ ok: false, reason: "email not configured" });

  const mail = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });

  // New pilot requests from the website go to the owner's own inbox.
  const { data: leads } = await db.from("pilot_requests").select("*").is("notified_at", null).order("created_at");
  let leadMail = 0;
  if (leads?.length) {
    const rows = leads.map((l) => `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(l.name)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(l.company)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(l.contact)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(l.staff_count ?? "")}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(l.lang ?? "")}</td></tr>`).join("");
    try {
      await mail.sendMail({ from: `Muhla <${user}>`, to: OWNER, subject: `Muhla: ${leads.length} new pilot request(s)`,
        html: `<div style="font-family:Arial,sans-serif"><h2 style="color:#8a1538">New pilot requests</h2><table style="border-collapse:collapse;font-size:14px"><tr><th align="left" style="padding:6px 10px">Name</th><th align="left" style="padding:6px 10px">Company</th><th align="left" style="padding:6px 10px">Contact</th><th align="left" style="padding:6px 10px">Staff</th><th align="left" style="padding:6px 10px">Language</th></tr>${rows}</table></div>`,
        text: leads.map((l) => `${l.name} | ${l.company} | ${l.contact} | ${l.staff_count ?? ""}`).join("\n") });
      await db.from("pilot_requests").update({ notified_at: new Date().toISOString() }).in("id", leads.map((l) => l.id));
      leadMail = leads.length;
    } catch (e) { return Response.json({ ok: false, leads_error: (e as Error).message }, { status: 500 }); }
  }
  // Renewal service requests from inside the app also go to the owner.
  const { data: rens } = await db.from("renewal_requests")
    .select("id, contact_phone, note, created_at, requested_by, companies(name), documents(doc_type, expires_on, employees(full_name))")
    .is("notified_at", null).order("created_at");
  let renMail = 0;
  if (rens?.length) {
    const rowsR = [];
    for (const r of rens as any[]) {
      const u = await db.auth.admin.getUserById(r.requested_by);
      rowsR.push(`<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(r.companies?.name)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(r.documents?.employees?.full_name ?? "Company")}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(TYPES[r.documents?.doc_type] ?? "")}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(r.documents?.expires_on)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(r.contact_phone)}<br>${esc(u.data?.user?.email ?? "")}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(r.note ?? "")}</td></tr>`);
    }
    try {
      await mail.sendMail({ from: `Muhla <${user}>`, to: OWNER, subject: `Muhla: ${rens.length} renewal request(s) to handle`,
        html: `<div style="font-family:Arial,sans-serif"><h2 style="color:#8a1538">Renewal requests</h2><p>A customer asked Muhla to handle these renewals. Call them within one working day.</p><table style="border-collapse:collapse;font-size:14px"><tr><th align="left" style="padding:6px 10px">Company</th><th align="left" style="padding:6px 10px">Person</th><th align="left" style="padding:6px 10px">Document</th><th align="left" style="padding:6px 10px">Expires</th><th align="left" style="padding:6px 10px">Contact</th><th align="left" style="padding:6px 10px">Note</th></tr>${rowsR.join("")}</table></div>`,
        text: `${rens.length} renewal request(s). Open your Muhla inbox in HTML view for details.` });
      await db.from("renewal_requests").update({ notified_at: new Date().toISOString() }).in("id", rens.map((r: any) => r.id));
      renMail = rens.length;
    } catch (e) { return Response.json({ ok: false, renewals_error: (e as Error).message }, { status: 500 }); }
  }
  if (new URL(req.url).searchParams.get("mode") === "leads") return Response.json({ ok: true, leads: leadMail, renewals: renMail });

  const today = qatarToday();
  const horizon = new Date(Date.parse(today + "T00:00:00Z") + 60 * 864e5).toISOString().slice(0, 10);
  const { data: docs, error } = await db.from("documents")
    .select("id, company_id, employee_id, doc_type, label, expires_on, employees(full_name, active), companies(name, reminder_email)")
    .lte("expires_on", horizon);
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });

  const { data: sent } = await db.from("reminders_sent").select("document_id, threshold, expires_on");
  const done = new Set((sent ?? []).map((r) => `${r.document_id}|${r.threshold}|${r.expires_on}`));

  // Pick, for each document, the tightest threshold it has reached and not yet been told about.
  const byCompany = new Map<string, { name: string; to: string; items: any[] }>();
  const marks: { document_id: string; threshold: number; expires_on: string }[] = [];
  for (const d of docs ?? []) {
    const emp: any = d.employees, co: any = d.companies;
    if (d.employee_id && emp && emp.active === false) continue;
    if (!co?.reminder_email) continue;
    const left = dayDiff(today, d.expires_on);
    const t = THRESHOLDS.filter((x) => left <= x).sort((a, b) => a - b)[0];
    if (t === undefined || done.has(`${d.id}|${t}|${d.expires_on}`)) continue;
    const g = byCompany.get(d.company_id) ?? { name: co.name, to: co.reminder_email, items: [] };
    g.items.push({ who: emp?.full_name ?? co.name, what: TYPES[d.doc_type] + (d.label ? ` · ${d.label}` : ""), date: d.expires_on, left });
    byCompany.set(d.company_id, g);
    marks.push({ document_id: d.id, threshold: t, expires_on: d.expires_on });
  }

  let emails = 0; const failed: string[] = [];
  for (const [cid, g] of byCompany) {
    g.items.sort((a, b) => a.left - b.left);
    const rows = g.items.map((i) => `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(i.who)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(i.what)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(i.date)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;color:${i.left <= 7 ? "#c62828" : "#b26a00"}">${i.left < 0 ? `Expired ${-i.left} days ago` : i.left === 0 ? "Today" : `In ${i.left} days`}</td></tr>`).join("");
    const html = `<div style="font-family:Arial,sans-serif;color:#1c1317"><h2 style="color:#8a1538">Muhla · ${esc(g.name)}</h2>
      <p>${g.items.length} document(s) need renewing soon. / ${g.items.length} مستند يحتاج إلى تجديد قريباً.</p>
      <table style="border-collapse:collapse;font-size:14px"><tr><th align="left" style="padding:6px 10px">Name</th><th align="left" style="padding:6px 10px">Document</th><th align="left" style="padding:6px 10px">Expires</th><th align="left" style="padding:6px 10px">Status</th></tr>${rows}</table>
      <p><a href="https://mrrobicheaux0bat.github.io/muhla/app/">Open Muhla</a></p></div>`;
    const text = g.items.map((i) => `${i.who} — ${i.what} — ${i.date}`).join("\n");
    try {
      await mail.sendMail({ from: `Muhla <${user}>`, to: g.to, subject: `Muhla: ${g.items.length} document(s) expiring soon at ${g.name}`, html, text });
      emails++;
      const mine = marks.filter((m) => (docs ?? []).find((d) => d.id === m.document_id)?.company_id === cid);
      if (mine.length) await db.from("reminders_sent").insert(mine);
    } catch (e) { failed.push(`${g.name}: ${(e as Error).message}`); }
  }
  return Response.json({ ok: failed.length === 0, today, companies: byCompany.size, emails, leads: leadMail, failed });
});
