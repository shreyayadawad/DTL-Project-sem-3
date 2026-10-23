/* Pass It On – frontend only. Data lives in localStorage for now.
   When the backend is ready, replace load()/save() with API calls. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- storage ---------- */
const load = (k, fb) => { try { return JSON.parse(localStorage.getItem(k)) ?? fb; } catch { return fb; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast("Storage is full. Try a smaller photo."); } };

let users = load("pio_users", []);
let me = load("pio_me", null);                 // signed-in user (never holds the password)
let listings = load("pio_listings", null);
let borrowPosts = load("pio_borrow", []);
let wishlists = load("pio_wishlists", []);
let notes = load("pio_notes", []);

const CATEGORIES = ["Lab gear", "Tech & gadgets", "Project components", "Hostel & transit", "Study & leisure", "Other"];
const STARTER_KIT = ["mattress", "bucket", "lab coat", "scientific calculator", "drafter"];

if (!listings) {
  const s = (name, phone, year, branch) => ({ name, phone, year, branch });
  listings = [
    { id: 1, item: "Scientific calculator", category: "Tech & gadgets", price: 400, condition: "Good", photo: "", bundle: [], seller: s("Rohan K", "9000000001", "3rd year", "CSE") },
    { id: 2, item: "Lab coat", category: "Lab gear", price: 0, condition: "Used", photo: "", bundle: [], seller: s("Ananya S", "9000000002", "2nd year", "ECE") },
    { id: 3, item: "Lab coat", category: "Lab gear", price: 150, condition: "Like new", photo: "", bundle: [], seller: s("Vikram P", "9000000003", "4th year", "ME") },
    { id: 4, item: "Mattress", category: "Hostel & transit", price: 700, condition: "Good", photo: "", bundle: [], seller: s("Sneha R", "9000000004", "4th year", "ISE") },
    { id: 5, item: "First-year starter kit", category: "Hostel & transit", price: 1200, condition: "Good", photo: "", bundle: ["bucket", "lab coat", "drafter", "scientific calculator"], seller: s("Karthik M", "9000000005", "4th year", "CSE") },
  ];
  save("pio_listings", listings);
}

/* ---------- utilities ---------- */
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2600);
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;   // textContent keeps user input safe
  return e;
}
const rupees = n => (n === 0 ? "Free" : "₹" + n);
const norm = s => s.trim().toLowerCase();
const lines = s => (s || "").split("\n").map(x => x.trim()).filter(Boolean);
const sameThing = (a, b) => { a = norm(a); b = norm(b); return a.includes(b) || b.includes(a); };
const listingMatches = (l, w) => sameThing(l.item, w) || (l.bundle || []).some(b => sameThing(b, w));
const catOf = l => l.category || "Other";
const contactLine = u => `${u.name} · ${u.year}, ${u.branch} · 📞 ${u.phone}`;

function radioChips(box, name, options) {
  box.replaceChildren();
  options.forEach(([value, label], i) => {
    const wrap = el("label", "chip");
    const input = el("input");
    input.type = "radio"; input.name = name; input.value = value; input.checked = i === 0;
    wrap.append(input, el("span", "", label));
    box.append(wrap);
  });
}
const picked = name => document.querySelector(`input[name="${name}"]:checked`)?.value || "";

/* ---------- navigation (guarded by sign-in) ---------- */
function show(id) {
  if (!me) id = "auth";
  else if (id === "auth") id = "home";
  $$(".view").forEach(v => v.classList.toggle("active", v.id === id));
  $$("#nav button").forEach(b => b.classList.toggle("current", b.dataset.go === id));
  $("#nav").hidden = !me;
  window.scrollTo(0, 0);
  if (id === "home") renderRecent();
  if (id === "sell") renderMine();
  if (id === "alerts") renderAlerts();
  updateBadge();
}
document.addEventListener("click", e => {
  const go = e.target.closest("[data-go]");
  if (go) { e.preventDefault(); show(go.dataset.go); }
});

/* ---------- sign up / sign in ---------- */
function authTab(which) {
  $$("[data-auth]").forEach(t => t.classList.toggle("active", t.dataset.auth === which));
  $("#signupForm").hidden = which !== "signup";
  $("#signinForm").hidden = which !== "signin";
}
$$("[data-auth]").forEach(t => t.addEventListener("click", () => authTab(t.dataset.auth)));

function startSession(user) {
  const { password, ...safe } = user;
  me = safe;
  save("pio_me", me);
  show("home");
}
$("#signupForm").addEventListener("submit", e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  if (users.some(u => u.phone === d.phone)) {
    authTab("signin");
    $("#signinForm [name=phone]").value = d.phone;
    return toast("An account with this number exists. Please sign in.");
  }
  users.push(d);
  save("pio_users", users);
  e.target.reset();
  toast("Welcome to Pass It On!");
  startSession(d);
});
$("#signinForm").addEventListener("submit", e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  const user = users.find(u => u.phone === d.phone && u.password === d.password);
  if (!user) return toast("Phone number or password is wrong.");
  e.target.reset();
  toast("Welcome back, " + user.name.split(" ")[0] + ".");
  startSession(user);
});
$("#signoutBtn").addEventListener("click", () => {
  me = null;
  localStorage.removeItem("pio_me");
  authTab("signin");
  show("auth");
  toast("Signed out.");
});

/* ---------- selling ---------- */
function shrinkImage(file, max = 500) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = img.width * k; c.height = img.height * k;
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.75));
    };
    img.src = URL.createObjectURL(file);
  });
}
let photoData = "";
$("#photoInput").addEventListener("change", async e => {
  const f = e.target.files[0];
  if (!f) return;
  photoData = await shrinkImage(f);
  const p = $("#photoPreview");
  p.src = photoData; p.hidden = false;
});
radioChips($("#sellChips"), "sellCat", CATEGORIES.map(c => [c, c]));
$("#bundleToggle").addEventListener("change", e => { $("#bundleBox").hidden = !e.target.checked; });

$("#sellForm").addEventListener("submit", e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  const listing = {
    id: Date.now(), item: d.item.trim(), category: picked("sellCat"), price: Number(d.price),
    condition: d.condition, photo: photoData,
    bundle: $("#bundleToggle").checked ? lines(d.bundle) : [], seller: me
  };
  listings.unshift(listing);
  save("pio_listings", listings);
  notifyWishlists(listing);
  e.target.reset(); $("#photoPreview").hidden = true; photoData = ""; $("#bundleBox").hidden = true;
  renderMine();
  toast("Item listed.");
});

function itemCard(l, withContact = false) {
  const card = el("article", "card item");
  const img = el("img");
  if (l.photo) { img.src = l.photo; img.alt = l.item; }
  card.append(img);
  const body = el("div", "body");
  body.append(
    el("span", "name", l.item),
    el("span", "price" + (l.price === 0 ? " free" : ""), rupees(l.price)),
    el("span", "meta", catOf(l) + " · " + l.condition)
  );
  if (l.bundle && l.bundle.length) body.append(el("span", "meta", "Includes: " + l.bundle.join(", ")));
  if (withContact) body.append(el("div", "contact", contactLine(l.seller)));
  card.append(body);
  return card;
}
function renderMine() {
  const box = $("#myListings");
  const mine = listings.filter(l => l.seller.phone === me.phone);
  box.replaceChildren();
  if (!mine.length) return box.append(el("p", "empty", "Nothing listed yet. Your items will show up here."));
  mine.forEach(l => {
    const c = itemCard(l);
    const del = el("button", "btn ghost small", "Remove");
    del.onclick = () => { listings = listings.filter(x => x.id !== l.id); save("pio_listings", listings); renderMine(); };
    c.querySelector(".body").append(del);
    box.append(c);
  });
}

/* ---------- home: browse with category + free filters ---------- */
let homeCat = "All", freeOnly = false;
function renderChips() {
  const box = $("#homeChips");
  box.replaceChildren();
  const add = (label, active, fn) => {
    const b = el("button", "chip" + (active ? " active" : ""), label);
    b.type = "button"; b.onclick = fn; box.append(b);
  };
  add("All", homeCat === "All", () => { homeCat = "All"; renderRecent(); });
  CATEGORIES.forEach(c => add(c, homeCat === c, () => { homeCat = c; renderRecent(); }));
  add("Free only", freeOnly, () => { freeOnly = !freeOnly; renderRecent(); });
}
function renderRecent() {
  renderChips();
  const box = $("#recent");
  box.replaceChildren();
  const list = listings.filter(l => (homeCat === "All" || catOf(l) === homeCat) && (!freeOnly || l.price === 0));
  if (!list.length) return box.append(el("p", "empty", "Nothing here yet. Try another category or list something yourself."));
  list.forEach(l => box.append(itemCard(l)));
}

/* ---------- buying: items + budget (+ optional category) ---------- */
radioChips($("#buyChips"), "buyCat", [["", "Any"], ...CATEGORIES.map(c => [c, c])]);
$("#starterBtn").addEventListener("click", () => {
  $("#buyForm [name=items]").value = STARTER_KIT.join("\n");
  toast("Starter list added. Edit it however you like.");
});

$("#buyForm").addEventListener("submit", e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  const wanted = lines(d.items);
  const budget = Number(d.budget);
  const cat = picked("buyCat");
  const out = $("#buyResults");
  out.replaceChildren();

  let total = 0, missing = [];
  wanted.forEach(w => {
    const matches = listings
      .filter(l => listingMatches(l, w) && l.seller.phone !== me.phone && (!cat || catOf(l) === cat))
      .sort((a, b) => a.price - b.price);
    const group = el("div", "match-group");
    group.append(el("h3", "", w));
    if (!matches.length) {
      missing.push(w);
      group.append(el("p", "empty", "No sellers yet for this item."));
    } else {
      total += matches[0].price;
      const grid = el("div", "grid");
      matches.forEach(m => grid.append(itemCard(m, true)));
      group.append(grid);
    }
    out.append(group);
  });

  const fits = total <= budget;
  const sum = el("div", "card summary" + (fits ? " ok" : ""));
  sum.append(el("strong", "", `Cheapest combination: ₹${total} of your ₹${budget} budget.`));
  sum.append(el("p", "meta", fits
    ? "You're within budget. Contact the sellers below to arrange pickup."
    : `That's ₹${total - budget} over budget. Try raising it or asking sellers to lower the price.`));
  if (missing.length) sum.append(el("p", "meta", "Not found yet: " + missing.join(", ") + ". Use “Save as alert” to hear when they're listed."));
  out.prepend(sum);
});

/* ---------- wishlist alerts ---------- */
$("#saveAlert").addEventListener("click", () => {
  const f = $("#buyForm");
  const items = lines(f.items.value);
  if (!items.length || f.budget.value === "") return toast("Add your items and budget first.");
  wishlists.push({ id: Date.now(), phone: me.phone, items, budget: Number(f.budget.value), cat: picked("buyCat") });
  save("pio_wishlists", wishlists);
  toast("Saved. We'll alert you when a match is listed.");
});
function notifyWishlists(l) {
  wishlists.forEach(w => {
    const hit = w.phone !== l.seller.phone && l.price <= w.budget &&
      (!w.cat || catOf(l) === w.cat) && w.items.some(i => listingMatches(l, i));
    if (hit) notes.unshift({ id: Date.now() + Math.random(), to: w.phone, text: `${l.item} (${rupees(l.price)}) matches your saved list.`, seller: l.seller, read: false });
  });
  save("pio_notes", notes);
}
function updateBadge() {
  const n = me ? notes.filter(x => x.to === me.phone && !x.read).length : 0;
  const b = $("#alertBadge");
  b.textContent = n; b.hidden = n === 0;
}
function renderAlerts() {
  const box = $("#alertList");
  box.replaceChildren();
  const mine = notes.filter(x => x.to === me.phone);
  if (!mine.length) box.append(el("p", "empty", "No alerts yet. Save a list on the Buy page and we'll watch for matches."));
  mine.forEach(n => {
    const c = el("div", "card note" + (n.read ? "" : " unread"));
    c.append(el("strong", "", n.text), el("div", "contact", contactLine(n.seller)));
    box.append(c);
  });
  notes.forEach(n => { if (n.to === me.phone) n.read = true; });
  save("pio_notes", notes);

  const wl = $("#wishList");
  wl.replaceChildren();
  const lists = wishlists.filter(w => w.phone === me.phone);
  if (!lists.length) wl.append(el("p", "empty", "No saved lists."));
  lists.forEach(w => {
    const c = el("div", "card note");
    c.append(el("strong", "", w.items.join(", ")), el("p", "meta", `Budget ₹${w.budget}${w.cat ? " · " + w.cat : ""}`));
    const del = el("button", "btn ghost small", "Delete");
    del.onclick = () => { wishlists = wishlists.filter(x => x.id !== w.id); save("pio_wishlists", wishlists); renderAlerts(); };
    c.append(del); wl.append(c);
  });
}

/* ---------- borrow / lend ---------- */
let mode = "need";
$$("[data-mode]").forEach(t => t.addEventListener("click", () => {
  mode = t.dataset.mode;
  $$("[data-mode]").forEach(x => x.classList.toggle("active", x === t));
  $("#borrowSubmit").textContent = mode === "need" ? "Find lenders" : "Post my offer";
  $("#borrowResults").replaceChildren();
}));
$("#borrowForm").addEventListener("submit", e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  if (d.from >= d.to) return toast("End time must be after start time.");
  borrowPosts.unshift({ id: Date.now(), type: mode, ...d, user: me });
  save("pio_borrow", borrowPosts);

  const matches = borrowPosts.filter(p =>
    p.type !== mode && p.user.phone !== me.phone && p.date === d.date && sameThing(p.item, d.item) &&
    (mode === "need" ? p.from <= d.from && p.to >= d.to : d.from <= p.from && d.to >= p.to));

  const out = $("#borrowResults");
  out.replaceChildren(el("h3", "", mode === "need" ? "People who can lend" : "People who need this"));
  if (!matches.length) { out.append(el("p", "empty", "No match yet. Your post is saved, so check back soon.")); return toast("Posted."); }
  matches.forEach(m => {
    const c = el("div", "card note");
    c.append(el("strong", "", `${m.item} · ${m.from}–${m.to}`), el("div", "contact", contactLine(m.user)));
    out.append(c);
  });
});

/* ---------- start ---------- */
authTab("signup");
show(me ? "home" : "auth");