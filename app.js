const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const app = $("#app");
const config = window.KHAKLONG_CONFIG || {};
const money = value => new Intl.NumberFormat("th-TH", { maximumFractionDigits: 2 }).format(Number(value || 0));
const h = value => String(value ?? "").replace(/[&<>'"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[c]));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let db = null;
let realtimeChannel = null;
let statusTimer = null;
const state = {
  session: null, shop: null, view: "orders", orders: [], menu: [], tables: [],
  publicData: null, category: "ทั้งหมด", cart: [], selectedItem: null, currentOrder: null
};

function toast(message, type = "info") {
  const root = $("#toast-root");
  root.innerHTML = `<div class="toast ${type}">${h(message)}</div>`;
  setTimeout(() => { if (root) root.innerHTML = ""; }, 2600);
}

function errorText(error) {
  const raw = error?.message || String(error || "เกิดข้อผิดพลาด");
  if (/Invalid login credentials/i.test(raw)) return "อีเมลหรือรหัสผ่านไม่ถูกต้อง";
  if (/Email not confirmed/i.test(raw)) return "กรุณายืนยันอีเมลก่อนเข้าสู่ระบบ";
  if (/User already registered/i.test(raw)) return "อีเมลนี้สมัครไว้แล้ว กรุณาเข้าสู่ระบบ";
  if (/rate limit/i.test(raw)) return "ทำรายการถี่เกินไป กรุณารอสักครู่";
  return raw;
}

function baseUrl() {
  return (config.appBaseUrl || `${location.origin}${location.pathname}`).replace(/\/$/, "/");
}

async function init() {
  if (!config.supabaseUrl || !config.supabaseAnonKey || /YOUR_/.test(config.supabaseUrl + config.supabaseAnonKey)) {
    renderSetupPending(); return;
  }
  db = supabase.createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  const params = new URLSearchParams(location.search);
  if (params.get("shop") && params.get("table")) {
    await loadCustomer(params.get("shop"), params.get("table")); return;
  }
  if (params.get("order")) {
    await loadOrderStatus(params.get("order")); return;
  }

  const { data } = await db.auth.getSession();
  state.session = data.session;
  db.auth.onAuthStateChange(async (_event, session) => {
    state.session = session;
    if (session && new URLSearchParams(location.search).get("merchant") === "1") await loadMerchant();
  });

  if (params.get("merchant") === "1") {
    if (state.session) await loadMerchant(); else renderAuth(params.get("signup") === "1" ? "signup" : "login");
  } else renderLanding();
}

function renderSetupPending() {
  app.innerHTML = `<main class="landing"><section class="landing-card"><div class="logo"><div class="logo-mark">🍳</div><div class="logo-name">KhaKlong</div></div><h1>กำลังเตรียม<em>ระบบจริง</em></h1><p>หน้าเว็บพร้อมแล้ว เหลือเชื่อมฐานข้อมูลสำหรับร้านค้า เมนู โต๊ะ และออเดอร์</p><div class="form-error">ยังไม่ได้ตั้งค่า Supabase</div></section></main>`;
}

function renderLanding() {
  app.innerHTML = `<main class="landing"><section class="landing-card">
    <div class="logo"><div class="logo-mark">🍳</div><div class="logo-name">KhaKlong</div></div>
    <h1>สั่งง่าย<br><em>ร้านรับไว</em></h1>
    <p>ระบบ QR รับออเดอร์สำหรับร้านอาหารตามสั่งและร้านก๋วยเตี๋ยว ลูกค้าไม่ต้องติดตั้งแอป</p>
    <div class="landing-actions"><button class="primary" id="merchant-start">เข้าสู่ระบบร้านค้า</button><button class="secondary" id="signup-start">สมัครร้านใหม่</button></div>
    <p style="text-align:center"><button class="link-btn" id="how-to">ดูวิธีทดลองระบบ</button></p>
    <p class="tiny" style="margin-top:22px">เริ่มต้นใช้งานได้ทันที • จัดการร้านผ่านมือถือ</p>
  </section></main>`;
  $("#merchant-start").onclick = () => { history.pushState({}, "", `${location.pathname}?merchant=1`); renderAuth("login"); };
  $("#signup-start").onclick = () => { history.pushState({}, "", `${location.pathname}?merchant=1&signup=1`); renderAuth("signup"); };
  $("#how-to").onclick = () => alert("ร้านค้าสมัครและสร้างโต๊ะ จากนั้นนำ QR ของโต๊ะไปสแกนด้วยมือถืออีกเครื่องเพื่อส่งออเดอร์จริง");
}

function renderAuth(mode = "login", message = "") {
  const signup = mode === "signup";
  app.innerHTML = `<main class="auth-shell"><section class="auth-art"><div class="logo"><div class="logo-mark">🍳</div><div class="logo-name">KhaKlong</div></div><div><h1>รับออเดอร์จากทุกโต๊ะในมือถือเครื่องเดียว</h1><p>สร้างร้าน เพิ่มเมนู และพิมพ์ QR แยกแต่ละโต๊ะได้ทันที</p></div></section><section class="auth-panel"><div class="auth-box">
    <button class="link-btn" id="back-home">← กลับหน้าแรก</button>
    <h2>${signup ? "สร้างบัญชีร้านค้า" : "เข้าสู่ระบบร้านค้า"}</h2><p class="muted">${signup ? "ทดลองระบบได้ฟรีในช่วงทดสอบ" : "จัดการออเดอร์ เมนู และโต๊ะของร้าน"}</p>
    ${message ? `<div class="form-success">${h(message)}</div>` : ""}<div id="auth-error"></div>
    <form id="auth-form"><div class="field"><label>อีเมล</label><input type="email" name="email" required autocomplete="email" placeholder="owner@example.com"></div><div class="field"><label>รหัสผ่าน</label><input type="password" name="password" required minlength="6" autocomplete="${signup ? "new-password" : "current-password"}" placeholder="อย่างน้อย 6 ตัวอักษร"></div><button class="primary full" type="submit">${signup ? "สมัครบัญชีร้านค้า" : "เข้าสู่ระบบ"}</button></form>
    <p style="text-align:center">${signup ? "มีบัญชีแล้ว?" : "ยังไม่มีบัญชี?"} <button class="link-btn" id="toggle-auth">${signup ? "เข้าสู่ระบบ" : "สมัครใหม่"}</button></p>
  </div></section></main>`;
  $("#back-home").onclick = () => { history.pushState({}, "", location.pathname); renderLanding(); };
  $("#toggle-auth").onclick = () => renderAuth(signup ? "login" : "signup");
  $("#auth-form").onsubmit = async e => {
    e.preventDefault(); const button = $("button[type=submit]", e.currentTarget); button.disabled = true;
    const values = Object.fromEntries(new FormData(e.currentTarget));
    const result = signup ? await db.auth.signUp({ email: values.email, password: values.password }) : await db.auth.signInWithPassword(values);
    button.disabled = false;
    if (result.error) { $("#auth-error").innerHTML = `<div class="form-error">${h(errorText(result.error))}</div>`; return; }
    if (signup && !result.data.session) { renderAuth("login", "สมัครสำเร็จ กรุณาตรวจอีเมลเพื่อยืนยันบัญชี"); return; }
    state.session = result.data.session; await loadMerchant();
  };
}

async function loadMerchant() {
  clearInterval(statusTimer);
  const { data: shops, error } = await db.from("shops").select("*").order("created_at").limit(1);
  if (error) { renderFatal(error); return; }
  if (!shops.length) { renderOnboarding(); return; }
  state.shop = shops[0]; state.view = state.view || "orders";
  await Promise.all([fetchMenu(), fetchTables(), fetchOrders()]);
  subscribeOrders(); renderMerchant();
}

function renderOnboarding() {
  app.innerHTML = `<main class="auth-shell"><section class="auth-art"><div class="logo"><div class="logo-mark">🍳</div><div class="logo-name">KhaKlong</div></div><div><h1>ตั้งร้านครั้งเดียว<br>พร้อมรับออเดอร์</h1><p>ระบบจะสร้างรหัสร้านและเมนูตัวอย่างให้แก้ไขต่อได้</p></div></section><section class="auth-panel"><div class="auth-box"><h2>สร้างร้านของคุณ</h2><p class="muted">ใช้เวลาประมาณ 1 นาที</p><div id="setup-error"></div><form id="shop-form"><div class="field"><label>ชื่อร้าน</label><input name="name" required maxlength="80" placeholder="เช่น ก๋วยเตี๋ยวป้าแดง"></div><div class="field"><label>ประเภทร้าน</label><select name="type"><option value="mixed">อาหารตามสั่งและก๋วยเตี๋ยว</option><option value="made-to-order">ร้านอาหารตามสั่ง</option><option value="noodle">ร้านก๋วยเตี๋ยว</option></select></div><div class="field"><label>เบอร์โทร (ไม่บังคับ)</label><input name="phone" inputmode="tel" placeholder="08x-xxx-xxxx"></div><button class="primary full" type="submit">สร้างร้านและเมนูตัวอย่าง</button></form></div></section></main>`;
  $("#shop-form").onsubmit = async e => {
    e.preventDefault(); const button = $("button[type=submit]", e.currentTarget); button.disabled = true;
    const v = Object.fromEntries(new FormData(e.currentTarget));
    const slug = `kq-${crypto.randomUUID().slice(0, 8)}`;
    const { data: shop, error } = await db.from("shops").insert({ owner_id: state.session.user.id, name: v.name.trim(), phone: v.phone.trim(), slug }).select().single();
    if (error) { $("#setup-error").innerHTML = `<div class="form-error">${h(errorText(error))}</div>`; button.disabled = false; return; }
    state.shop = shop;
    const sample = sampleMenu(v.type).map((m, i) => ({ ...m, shop_id: shop.id, sort_order: i }));
    await db.from("menu_items").insert(sample);
    await db.from("restaurant_tables").insert([1,2,3,4,5].map(n => ({ shop_id: shop.id, table_number: String(n).padStart(2, "0") })));
    toast("สร้างร้านเรียบร้อยแล้ว"); await loadMerchant();
  };
}

function sampleMenu(type) {
  const foodChoices = { choices: [
    { key: "special", label: "พิเศษ", price: 10, group: "ขนาด" }, { key: "fried-egg", label: "ไข่ดาว", price: 10, group: "เพิ่มอาหาร" },
    { key: "not-spicy", label: "ไม่เผ็ด", price: 0, group: "ความเผ็ด" }, { key: "spicy", label: "เผ็ด", price: 0, group: "ความเผ็ด" }
  ]};
  const noodleChoices = { choices: [
    { key: "thin", label: "เส้นเล็ก", price: 0, group: "เส้น" }, { key: "wide", label: "เส้นใหญ่", price: 0, group: "เส้น" },
    { key: "noodle", label: "บะหมี่", price: 0, group: "เส้น" }, { key: "tom-yum", label: "ต้มยำ", price: 5, group: "รูปแบบ" },
    { key: "dry", label: "แห้ง", price: 0, group: "รูปแบบ" }, { key: "special", label: "พิเศษ", price: 10, group: "ขนาด" }
  ]};
  const made = [
    { name: "กะเพราหมูสับ", category: "อาหารตามสั่ง", description: "เลือกความเผ็ดและเพิ่มไข่ดาวได้", emoji: "🍳", price: 50, options: foodChoices },
    { name: "ข้าวผัดหมู", category: "อาหารตามสั่ง", description: "ข้าวผัดหอมกระทะ", emoji: "🍚", price: 50, options: foodChoices }
  ];
  const noodle = [{ name: "ก๋วยเตี๋ยวหมู", category: "ก๋วยเตี๋ยว", description: "เลือกเส้น น้ำหรือแห้งได้", emoji: "🍜", price: 45, options: noodleChoices }];
  const drink = [{ name: "ชาไทย", category: "เครื่องดื่ม", description: "ชาไทยหวานมัน", emoji: "🥤", price: 30, options: { choices: [] } }];
  return type === "made-to-order" ? [...made, ...drink] : type === "noodle" ? [...noodle, ...drink] : [...made, ...noodle, ...drink];
}

async function fetchMenu() {
  const { data, error } = await db.from("menu_items").select("*").eq("shop_id", state.shop.id).order("sort_order").order("created_at");
  if (error) throw error; state.menu = data || [];
}
async function fetchTables() {
  const { data, error } = await db.from("restaurant_tables").select("*").eq("shop_id", state.shop.id).order("table_number");
  if (error) throw error; state.tables = data || [];
}
async function fetchOrders() {
  const { data, error } = await db.from("orders").select("*, restaurant_tables(table_number), order_items(*)").eq("shop_id", state.shop.id).order("created_at", { ascending: false }).limit(100);
  if (error) throw error; state.orders = data || [];
}
function subscribeOrders() {
  if (realtimeChannel) db.removeChannel(realtimeChannel);
  realtimeChannel = db.channel(`orders:${state.shop.id}`).on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `shop_id=eq.${state.shop.id}` }, async payload => {
    if (payload.eventType === "INSERT") { beep(); notifyOrder(); }
    await fetchOrders(); if (state.view === "orders" || state.view === "report") renderMerchant();
  }).subscribe();
}

function merchantShell(content) {
  const nav = [["orders","▣","ออเดอร์"],["menu","▤","เมนู"],["tables","▦","โต๊ะ/QR"],["report","▥","ยอดขาย"],["settings","⚙","ตั้งค่า"]];
  return `<div class="merchant"><header class="merchant-header"><div class="merchant-header-inner"><div><div class="eyebrow">KhaKlong</div><div class="merchant-store">${h(state.shop.name)}</div></div><div class="header-actions"><span class="store-state">● ${state.shop.is_open ? "ร้านเปิด" : "ร้านปิด"}</span><button class="secondary small hide-mobile" id="sign-out">ออกจากระบบ</button></div></div></header><div class="merchant-layout"><nav class="side-nav">${nav.map(n => `<button class="nav-btn ${state.view === n[0] ? "active" : ""}" data-view="${n[0]}">${n[1]} ${n[2]}</button>`).join("")}</nav><main class="main-panel">${content}</main></div></div>`;
}

function renderMerchant() {
  const views = { orders: ordersView, menu: menuView, tables: tablesView, report: reportView, settings: settingsView };
  app.innerHTML = merchantShell((views[state.view] || ordersView)());
  bindMerchantCommon();
  if (state.view === "orders") bindOrders();
  if (state.view === "menu") bindMenu();
  if (state.view === "tables") bindTables();
  if (state.view === "settings") bindSettings();
}
function bindMerchantCommon() {
  $$('[data-view]').forEach(b => b.onclick = async () => { state.view = b.dataset.view; if (state.view === "report") await fetchOrders(); renderMerchant(); });
  $("#sign-out")?.addEventListener("click", async () => { await db.auth.signOut(); state.session = null; state.shop = null; history.pushState({}, "", `${location.pathname}?merchant=1`); renderAuth("login"); });
}

function ordersView() {
  const active = state.orders.filter(o => !["paid","cancelled"].includes(o.status));
  const count = status => active.filter(o => o.status === status).length;
  return `<div class="page-head"><div><h1>ออเดอร์วันนี้</h1><p>ออเดอร์ใหม่จะแจ้งเตือนที่หน้านี้</p></div><button class="secondary small" id="refresh-orders">↻ รีเฟรช</button></div><div class="cards-3"><div class="metric hot"><strong>${count("new")}</strong><small>ออเดอร์ใหม่</small></div><div class="metric"><strong>${count("cooking")}</strong><small>กำลังทำ</small></div><div class="metric"><strong>${count("done")}</strong><small>รอคิดเงิน</small></div></div><div class="order-grid">${active.length ? active.map(orderCard).join("") : `<div class="empty"><div class="empty-icon">🍽️</div><h3>ยังไม่มีออเดอร์ค้าง</h3><p>ทดลองสแกน QR จากหน้าโต๊ะด้วยมือถืออีกเครื่อง</p></div>`}</div>`;
}
function orderCard(o) {
  const labels = { new:"ออเดอร์ใหม่",cooking:"กำลังทำ",done:"รอคิดเงิน" };
  const items = o.order_items || [];
  return `<article class="order-card ${o.status}"><div class="order-top"><div><div class="order-table">โต๊ะ ${h(o.restaurant_tables?.table_number || "-")}</div><div class="tiny muted">#${String(o.order_number).slice(-4)} • ${new Date(o.created_at).toLocaleTimeString("th-TH",{hour:"2-digit",minute:"2-digit"})}${o.customer_name ? ` • ${h(o.customer_name)}` : ""}</div></div><span class="order-status ${o.status}">${labels[o.status]}</span></div><div class="order-items">${items.map(i => `<div><div class="order-line"><span>${i.quantity} × ${h(i.name_snapshot)}</span><strong>${money(i.line_total)} ฿</strong></div>${(i.selected_options || []).length ? `<div class="order-options">${i.selected_options.map(x=>h(x.label)).join(" / ")}</div>` : ""}${i.note ? `<div class="order-options">หมายเหตุ: ${h(i.note)}</div>` : ""}</div>`).join("")}</div><div class="order-top"><strong>รวม ${money(o.total)} บาท</strong><div class="order-actions">${o.status === "new" ? `<button class="danger small" data-cancel="${o.id}">ยกเลิก</button><button class="primary small" data-status="${o.id}:cooking">รับออเดอร์</button>` : o.status === "cooking" ? `<button class="primary small" data-status="${o.id}:done">ทำเสร็จแล้ว</button>` : `<button class="primary small" data-status="${o.id}:paid">รับเงินและปิดบิล</button>`}</div></div></article>`;
}
function bindOrders() {
  $("#refresh-orders").onclick = async () => { await fetchOrders(); renderMerchant(); toast("อัปเดตออเดอร์แล้ว"); };
  $$('[data-status]').forEach(b => b.onclick = async () => { const [id,status]=b.dataset.status.split(":"); b.disabled=true; const { error }=await db.from("orders").update({status}).eq("id",id); if(error) toast(errorText(error)); else { await fetchOrders(); renderMerchant(); toast(status==="paid"?"ปิดบิลเรียบร้อย":"อัปเดตสถานะแล้ว"); } });
  $$('[data-cancel]').forEach(b => b.onclick = async () => { if(!confirm("ยกเลิกออเดอร์นี้ใช่ไหม?"))return; await db.from("orders").update({status:"cancelled"}).eq("id",b.dataset.cancel); await fetchOrders(); renderMerchant(); });
}

function menuView() {
  return `<div class="page-head"><div><h1>เมนูอาหาร</h1><p>${state.menu.length} รายการ • ปิดเมนูที่หมดได้ทันที</p></div><button class="primary small" id="add-menu">+ เพิ่มเมนู</button></div><section class="section-card">${state.menu.length ? state.menu.map(m => `<div class="list-row"><div class="item-main"><div class="item-emoji">${h(m.emoji)}</div><div><div class="item-title">${h(m.name)}</div><div class="tiny muted">${h(m.category)} • ${money(m.price)} บาท</div></div></div><div class="row-actions"><span class="badge ${m.is_available?"":"off"}">${m.is_available?"ขายอยู่":"หมด"}</span><button class="secondary small" data-toggle-menu="${m.id}:${!m.is_available}">${m.is_available?"ปิดเมนู":"เปิดขาย"}</button><button class="secondary small" data-edit-menu="${m.id}">แก้ไข</button></div></div>`).join("") : `<div class="empty">ยังไม่มีเมนู</div>`}</section>`;
}
function bindMenu() {
  $("#add-menu").onclick = () => openMenuModal();
  $$('[data-edit-menu]').forEach(b => b.onclick = () => openMenuModal(state.menu.find(m=>m.id===b.dataset.editMenu)));
  $$('[data-toggle-menu]').forEach(b => b.onclick = async () => { const [id,value]=b.dataset.toggleMenu.split(":"); await db.from("menu_items").update({is_available:value==="true"}).eq("id",id); await fetchMenu(); renderMerchant(); });
}
function openMenuModal(item = null) {
  const choices = item?.options?.choices || [];
  document.body.insertAdjacentHTML("beforeend", `<div class="modal-backdrop" id="menu-modal"><div class="modal"><div class="modal-head"><h2>${item?"แก้ไขเมนู":"เพิ่มเมนู"}</h2><button class="icon-btn" id="close-modal">×</button></div><form id="menu-form"><div class="field"><label>ชื่อเมนู</label><input name="name" required value="${h(item?.name||"")}" placeholder="เช่น กะเพราหมูสับ"></div><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div class="field"><label>หมวด</label><input name="category" required value="${h(item?.category||"อาหารตามสั่ง")}"></div><div class="field"><label>ราคา</label><input name="price" type="number" min="0" step="1" required value="${h(item?.price||"")}"></div></div><div style="display:grid;grid-template-columns:.35fr 1fr;gap:10px"><div class="field"><label>รูป</label><input name="emoji" maxlength="4" value="${h(item?.emoji||"🍽️")}"></div><div class="field"><label>คำอธิบาย</label><input name="description" value="${h(item?.description||"")}"></div></div><div class="field"><label>ตัวเลือกและราคาเพิ่ม</label><div class="choice-help">ใส่หนึ่งบรรทัดต่อหนึ่งตัวเลือก เช่น <b>ไข่ดาว|10|เพิ่มอาหาร</b></div><textarea name="choices" placeholder="พิเศษ|10|ขนาด&#10;ไข่ดาว|10|เพิ่มอาหาร">${h(choices.map(c=>`${c.label}|${c.price}|${c.group||"ตัวเลือก"}`).join("\n"))}</textarea></div><button class="primary full" type="submit">บันทึกเมนู</button></form></div></div>`);
  $("#close-modal").onclick = () => $("#menu-modal").remove();
  $("#menu-form").onsubmit = async e => {
    e.preventDefault(); const v=Object.fromEntries(new FormData(e.currentTarget));
    const parsed=v.choices.split("\n").map(x=>x.trim()).filter(Boolean).map((line,index)=>{const [label,price,group]=line.split("|");return{key:`c-${Date.now()}-${index}`,label:label.trim(),price:Number(price||0),group:(group||"ตัวเลือก").trim()}});
    const payload={shop_id:state.shop.id,name:v.name.trim(),category:v.category.trim(),price:Number(v.price),emoji:v.emoji||"🍽️",description:v.description.trim(),options:{choices:parsed}};
    const result=item?await db.from("menu_items").update(payload).eq("id",item.id):await db.from("menu_items").insert(payload);
    if(result.error){toast(errorText(result.error));return} $("#menu-modal").remove();await fetchMenu();renderMerchant();toast("บันทึกเมนูแล้ว");
  };
}

function tablesView() {
  return `<div class="page-head"><div><h1>โต๊ะและ QR</h1><p>ลูกค้าสแกน QR เพื่อเข้าหน้าเมนูของโต๊ะนั้น</p></div><button class="primary small" id="add-table">+ เพิ่มโต๊ะ</button></div><div class="table-grid">${state.tables.map(t => { const url=`${baseUrl()}?shop=${encodeURIComponent(state.shop.slug)}&table=${encodeURIComponent(t.token)}`; return `<article class="table-card"><div class="status-row"><div><div class="eyebrow">โต๊ะ</div><h3>${h(t.table_number)}</h3></div><span class="badge ${t.is_active?"":"off"}">${t.is_active?"ใช้งาน":"ปิด"}</span></div><div class="qr-box" data-qr="${h(url)}"></div><div class="copy-link">${h(url)}</div><div class="toolbar"><button class="secondary small" data-copy="${h(url)}">คัดลอกลิงก์</button><button class="secondary small" data-open="${h(url)}">เปิดทดสอบ</button></div></article>`; }).join("")}</div>`;
}
function bindTables() {
  $$('[data-qr]').forEach(el => new QRCode(el,{text:el.dataset.qr,width:144,height:144,colorDark:"#26221e",colorLight:"#ffffff",correctLevel:QRCode.CorrectLevel.M}));
  $$('[data-copy]').forEach(b => b.onclick=async()=>{await navigator.clipboard.writeText(b.dataset.copy);toast("คัดลอกลิงก์โต๊ะแล้ว")});
  $$('[data-open]').forEach(b => b.onclick=()=>window.open(b.dataset.open,"_blank","noopener"));
  $("#add-table").onclick=async()=>{const number=prompt("หมายเลขหรือชื่อโต๊ะ เช่น 06 หรือ A1");if(!number)return;const{error}=await db.from("restaurant_tables").insert({shop_id:state.shop.id,table_number:number.trim()});if(error)toast(errorText(error));else{await fetchTables();renderMerchant();toast("เพิ่มโต๊ะแล้ว")}};
}

function reportView() {
  const today=new Date();today.setHours(0,0,0,0);const paid=state.orders.filter(o=>o.status==="paid"&&new Date(o.created_at)>=today);const total=paid.reduce((s,o)=>s+Number(o.total),0);
  return `<div class="page-head"><div><h1>ยอดขายวันนี้</h1><p>นับจากบิลที่ปิดแล้ว</p></div></div><div class="report-hero"><span>ยอดขายรวม</span><strong>${money(total)} บาท</strong><small>${paid.length} บิล</small></div><div class="cards-3" style="margin-top:14px"><div class="metric"><strong>${paid.length}</strong><small>บิลที่ปิดแล้ว</small></div><div class="metric"><strong>${paid.length?money(total/paid.length):0}</strong><small>เฉลี่ยต่อบิล</small></div><div class="metric"><strong>${state.orders.filter(o=>o.status==="cancelled"&&new Date(o.created_at)>=today).length}</strong><small>ยกเลิก</small></div></div>`;
}

function settingsView() {
  return `<div class="page-head"><div><h1>ตั้งค่าร้าน</h1><p>จัดการสถานะร้านและการแจ้งเตือน</p></div></div><section class="section-card"><div class="status-row"><div><h2 style="margin:0">${state.shop.is_open?"เปิดรับออเดอร์":"หยุดรับออเดอร์"}</h2><p class="muted">เมื่อปิดร้าน ลูกค้าจะส่งออเดอร์ใหม่ไม่ได้</p></div><button class="switch ${state.shop.is_open?"on":""}" id="toggle-shop"><span></span></button></div></section><section class="section-card"><h2>เสียงและการแจ้งเตือน</h2><p class="muted">อนุญาตแจ้งเตือนเพื่อรับออเดอร์แม้กำลังเปิดแท็บอื่น</p><button class="secondary" id="enable-notification">เปิดการแจ้งเตือน</button></section><section class="section-card"><h2>ข้อมูลร้าน</h2><div class="list-row"><span>ชื่อร้าน</span><strong>${h(state.shop.name)}</strong></div><div class="list-row"><span>รหัสร้าน</span><code>${h(state.shop.slug)}</code></div><button class="danger full" style="margin-top:20px" id="mobile-sign-out">ออกจากระบบ</button></section>`;
}
function bindSettings() {
  $("#toggle-shop").onclick=async()=>{const value=!state.shop.is_open;const{error}=await db.from("shops").update({is_open:value}).eq("id",state.shop.id);if(error)toast(errorText(error));else{state.shop.is_open=value;renderMerchant();toast(value?"เปิดรับออเดอร์แล้ว":"หยุดรับออเดอร์แล้ว")}};
  $("#enable-notification").onclick=async()=>{if(!("Notification"in window)){toast("เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน");return}const result=await Notification.requestPermission();toast(result==="granted"?"เปิดการแจ้งเตือนแล้ว":"ยังไม่ได้รับอนุญาตแจ้งเตือน")};
  $("#mobile-sign-out").onclick=async()=>{await db.auth.signOut();history.pushState({},"",`${location.pathname}?merchant=1`);renderAuth("login")};
}

async function loadCustomer(shopSlug, tableToken) {
  app.innerHTML=`<div class="boot"><span class="spinner"></span><p>กำลังโหลดเมนู…</p></div>`;
  const {data,error}=await db.rpc("get_public_menu",{p_shop_slug:shopSlug,p_table_token:tableToken});
  if(error){renderPublicError(error);return}state.publicData=data;state.cart=[];state.category="ทั้งหมด";renderCustomerMenu();
}
function customerHead() { const d=state.publicData;return `<header class="customer-head"><div class="customer-head-row"><div><div class="eyebrow">สั่งอาหารที่ร้าน</div><div class="customer-title">${h(d.shop.name)}</div></div><div class="table-pill">โต๊ะ ${h(d.table.number)}</div></div></header>`; }
function renderCustomerMenu() {
  const d=state.publicData;if(!d.shop.is_open){renderClosed();return}const categories=["ทั้งหมด",...new Set(d.items.map(i=>i.category))];const items=d.items.filter(i=>state.category==="ทั้งหมด"||i.category===state.category);
  app.innerHTML=`<main class="customer"><div class="customer-wrap">${customerHead()}<div class="customer-content"><label class="search">🔍 <input id="customer-search" placeholder="ค้นหาเมนู"></label><div class="chips">${categories.map(c=>`<button class="chip ${state.category===c?"active":""}" data-category="${h(c)}">${h(c)}</button>`).join("")}</div><div class="menu-list" id="public-menu">${publicMenuCards(items)}</div></div></div>${state.cart.length?cartBar():""}</main>`;bindCustomerMenu();
}
function publicMenuCards(items){return items.length?items.map(i=>`<article class="menu-card" data-search-card="${h(i.name.toLowerCase())}"><div class="food-emoji">${h(i.emoji)}</div><div><div class="food-name">${h(i.name)}</div><div class="food-desc">${h(i.description)}</div><div class="food-bottom"><strong>เริ่ม ${money(i.price)} ฿</strong><button class="add-btn" data-public-item="${i.id}">+</button></div></div></article>`).join(""):`<div class="empty">ยังไม่มีเมนูในหมวดนี้</div>`}
function cartBar(){return `<button class="cart-bar" id="open-cart"><span class="cart-count">${state.cart.reduce((s,x)=>s+x.quantity,0)}</span><span class="cart-label">ดูตะกร้า</span><strong>${money(cartTotal())} ฿ ›</strong></button>`}
function bindCustomerMenu(){
  $$('[data-category]').forEach(b=>b.onclick=()=>{state.category=b.dataset.category;renderCustomerMenu()});
  $$('[data-public-item]').forEach(b=>b.onclick=()=>openPublicItem(state.publicData.items.find(i=>i.id===b.dataset.publicItem)));
  $("#open-cart")?.addEventListener("click",renderCart);
  $("#customer-search").oninput=e=>{const q=e.target.value.trim().toLowerCase();$$('[data-search-card]').forEach(x=>x.hidden=!x.dataset.searchCard.includes(q))};
}
function openPublicItem(item){state.selectedItem=item;const groups=[...new Set((item.options?.choices||[]).map(c=>c.group||"ตัวเลือก"))];app.innerHTML=`<main class="customer"><div class="option-sheet"><button class="secondary small" id="back-menu">← กลับเมนู</button><div style="font-size:74px;text-align:center;padding:20px">${h(item.emoji)}</div><h1>${h(item.name)}</h1><p class="muted">${h(item.description)}</p>${groups.map(g=>`<div class="option-group"><strong>${h(g)}</strong>${item.options.choices.filter(c=>(c.group||"ตัวเลือก")===g).map(c=>`<div class="option-row"><label><input type="checkbox" name="choice" value="${h(c.key)}"> ${h(c.label)}</label><span>${Number(c.price)?`+${money(c.price)} ฿`:""}</span></div>`).join("")}</div>`).join("")}<div class="field"><label>หมายเหตุ</label><textarea id="item-note" placeholder="เช่น ไม่ใส่ผัก ข้าวน้อย"></textarea></div><div class="option-row"><strong>จำนวน</strong><div class="quantity"><button id="qty-minus">−</button><strong id="qty">1</strong><button id="qty-plus">+</button></div></div><button class="primary full" id="add-cart">เพิ่มลงตะกร้า</button></div></main>`;let qty=1;$("#back-menu").onclick=renderCustomerMenu;$("#qty-minus").onclick=()=>{$("#qty").textContent=qty=Math.max(1,qty-1)};$("#qty-plus").onclick=()=>{$("#qty").textContent=qty=Math.min(20,qty+1)};$("#add-cart").onclick=()=>{const keys=$$('input[name=choice]:checked').map(x=>x.value);const choices=(item.options.choices||[]).filter(c=>keys.includes(c.key));state.cart.push({menu_item_id:item.id,name:item.name,base_price:Number(item.price),quantity:qty,selected_keys:keys,choices,note:$("#item-note").value.trim()});renderCustomerMenu();toast(`เพิ่ม ${item.name} แล้ว`)};}
function cartTotal(){return state.cart.reduce((sum,x)=>sum+(x.base_price+x.choices.reduce((s,c)=>s+Number(c.price||0),0))*x.quantity,0)}
function renderCart(){app.innerHTML=`<main class="customer"><div class="customer-wrap">${customerHead()}<div class="customer-content"><button class="secondary small" id="back-menu">← เลือกเพิ่ม</button><div class="page-head" style="margin-top:18px"><div><h1>ตรวจสอบรายการ</h1><p>${state.cart.length} รายการ</p></div></div>${state.cart.map((x,i)=>`<div class="cart-item"><div class="cart-row"><strong>${x.quantity} × ${h(x.name)}</strong><strong>${money((x.base_price+x.choices.reduce((s,c)=>s+Number(c.price||0),0))*x.quantity)} ฿</strong></div>${x.choices.length?`<div class="tiny muted">${x.choices.map(c=>h(c.label)).join(" / ")}</div>`:""}${x.note?`<div class="tiny muted">หมายเหตุ: ${h(x.note)}</div>`:""}<button class="link-btn" data-remove-cart="${i}">ลบ</button></div>`).join("")}<div class="total"><span>ยอดรวม</span><span>${money(cartTotal())} บาท</span></div><div class="field"><label>ชื่อผู้สั่งหรือที่นั่ง (ไม่บังคับ)</label><input id="customer-name" maxlength="60" placeholder="เช่น พี่เสื้อแดง"></div><div id="order-error"></div><button class="primary full" id="place-order">ส่งออเดอร์เข้าร้าน</button></div></div></main>`;$("#back-menu").onclick=renderCustomerMenu;$$('[data-remove-cart]').forEach(b=>b.onclick=()=>{state.cart.splice(+b.dataset.removeCart,1);state.cart.length?renderCart():renderCustomerMenu()});$("#place-order").onclick=placeOrder;}
async function placeOrder(){const button=$("#place-order");button.disabled=true;button.textContent="กำลังส่งออเดอร์…";const params=new URLSearchParams(location.search);const items=state.cart.map(x=>({menu_item_id:x.menu_item_id,quantity:x.quantity,selected_keys:x.selected_keys,note:x.note}));const{data,error}=await db.rpc("place_public_order",{p_shop_slug:params.get("shop"),p_table_token:params.get("table"),p_items:items,p_customer_name:$("#customer-name").value.trim()});if(error){button.disabled=false;button.textContent="ส่งออเดอร์เข้าร้าน";$("#order-error").innerHTML=`<div class="form-error">${h(errorText(error))}</div>`;return}state.cart=[];history.replaceState({},"",`${location.pathname}?order=${data.token}`);await loadOrderStatus(data.token,true)}

async function loadOrderStatus(token, justCreated=false){clearInterval(statusTimer);app.innerHTML=`<div class="boot"><span class="spinner"></span></div>`;const fetchStatus=async()=>{const{data,error}=await db.rpc("get_public_order_status",{p_token:token});if(error||!data){renderPublicError(error||new Error("ไม่พบออเดอร์"));return}state.currentOrder=data;renderOrderStatus(justCreated);justCreated=false};await fetchStatus();statusTimer=setInterval(fetchStatus,7000)}
function renderOrderStatus(justCreated){const o=state.currentOrder;const steps=[['new','ส่งถึงร้านแล้ว'],['cooking','ร้านรับออเดอร์แล้ว'],['done','อาหารพร้อมแล้ว'],['paid','ชำระเงินเรียบร้อย']];const rank={new:0,cooking:1,done:2,paid:3,cancelled:-1}[o.status];app.innerHTML=`<main class="customer"><div class="customer-wrap"><div class="success"><div class="success-mark">${o.status==='cancelled'?'×':'✓'}</div><div class="eyebrow">${h(o.shop_name)} • โต๊ะ ${h(o.table_number)}</div><h1>${o.status==='cancelled'?'ร้านยกเลิกออเดอร์':'ร้านได้รับออเดอร์แล้ว'}</h1><div class="queue-number">#${String(o.number).slice(-4)}</div><p>ยอดรวม ${money(o.total)} บาท</p><div class="status-timeline">${steps.map((s,i)=>`<div class="status-step ${i<=rank?'active':''}">${i<=rank?'✓':'○'} ${s[1]}</div>`).join("")}</div><p class="tiny muted">หน้านี้อัปเดตอัตโนมัติทุก 7 วินาที</p>${justCreated?'<div class="form-success">ส่งรายการสำเร็จแล้ว กรุณารอร้านกดรับ</div>':''}</div></div></main>`}
function renderClosed(){app.innerHTML=`<main class="customer"><div class="customer-wrap"><div class="closed"><span>🌙</span><h1>ร้านยังไม่เปิดรับออเดอร์</h1><p class="muted">กรุณาสอบถามพนักงานหรือกลับมาใหม่ภายหลัง</p></div></div></main>`}
function renderPublicError(error){app.innerHTML=`<main class="customer"><div class="customer-wrap"><div class="closed"><span>⚠️</span><h1>เปิดหน้านี้ไม่ได้</h1><p class="muted">${h(errorText(error))}</p></div></div></main>`}
function renderFatal(error){app.innerHTML=`<main class="landing"><section class="landing-card"><h1>ระบบขัดข้อง</h1><div class="form-error">${h(errorText(error))}</div><button class="primary" onclick="location.reload()">ลองอีกครั้ง</button></section></main>`}
function beep(){try{const ctx=new(window.AudioContext||window.webkitAudioContext)();const osc=ctx.createOscillator();const gain=ctx.createGain();osc.connect(gain);gain.connect(ctx.destination);osc.frequency.value=880;gain.gain.setValueAtTime(.2,ctx.currentTime);gain.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.7);osc.start();osc.stop(ctx.currentTime+.7)}catch{}}
function notifyOrder(){if("Notification"in window&&Notification.permission==="granted")new Notification("มีออเดอร์ใหม่",{body:`${state.shop.name} — เปิด KhaKlong เพื่อรับออเดอร์`})}

init().catch(renderFatal);
