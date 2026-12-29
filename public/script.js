/* Pass It On – frontend. Talks to the backend through /api (see server/app.js).
   The server decides who may see or change what; this file only shows the results. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const CATEGORIES = ["Lab gear", "Tech & gadgets", "Project components", "Hostel & transit", "Study & leisure", "Other"];
const STARTER_KIT = ["mattress", "bucket", "lab coat", "scientific calculator", "drafter"];
const CAT = {
  "Lab gear": ["🥼", "c-lab"], "Tech & gadgets": ["🎧", "c-tech"], "Project components": ["🔌", "c-proj"],
  "Hostel & transit": ["🛏️", "c-host"], "Study & leisure": ["📚", "c-study"], "Other": ["✨", "c-other"],
};
const catIcon = c => (CAT[c] || CAT.Other)[0];
const catClass = c => (CAT[c] || CAT.Other)[1];

let token = localStorage.getItem("pio_token");
let me = null;

/* ---------- API helper ---------- */
async function api(path, method = "GET", body) {
  const res = await fetch("/api" + path, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token) { endSession(); }   // token expired or invalid
  if (!res.ok) { const err = new Error(data.error || "Something went wrong"); err.status = res.status; throw err; }
  return data;
}
const run = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

/* ---------- utilities ---------- */
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2800);
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;   // textContent keeps user input safe
  return e;
}
const rupees = n => (n === 0 ? "Free" : "₹" + n);
const lines = s => (s || "").split("\n").map(x => x.trim()).filter(Boolean);
function studentInfoEl(seller) {
  const box = el("div", "contact seller-info");
  const who = el("div", "who");
  who.append(el("strong", "", seller.name), el("span", "meta", `${seller.year} · ${seller.branch}`));
  box.append(el("span", "avatar", seller.name.trim()[0].toUpperCase()), who);
  return box;
}
function approvedContactEl(u) {
  const box = el("div", "contact");
  const who = el("div", "who");
  who.append(el("strong", "", u.name), el("span", "meta", `${u.year} · ${u.branch}`));
  box.append(el("span", "avatar", u.name.trim()[0].toUpperCase()), who, el("strong", "phone-number", u.phone));
  return box;
}

function radioChips(box, name, options) {
  box.replaceChildren();
  options.forEach(([value, label, cls], i) => {
    const wrap = el("label", "chip " + (cls || ""));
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
  if (me) $("#greet").textContent = "Hey " + me.name.split(" ")[0] + " 👋";
  window.scrollTo(0, 0);
  if (!me) return;
  if (id === "home") run(renderHome)();
  if (id === "sell") run(renderMine)();
  if (id === "alerts") run(renderAlerts)();
  run(updateBadge)();
}
document.addEventListener("click", e => {
  const go = e.target.closest("[data-go]");
  if (go) { e.preventDefault(); show(go.dataset.go); }
});

/* ---------- sign up / sign in / sign out ---------- */
function authTab(which) {
  $$("[data-auth]").forEach(t => t.classList.toggle("active", t.dataset.auth === which));
  $("#signupForm").hidden = which !== "signup";
  $("#signinForm").hidden = which !== "signin";
}
$$("[data-auth]").forEach(t => t.addEventListener("click", () => authTab(t.dataset.auth)));

function startSession(data) {
  token = data.token; me = data.user;
  localStorage.setItem("pio_token", token);
  show("home");
}
function endSession() {
  token = null; me = null;
  localStorage.removeItem("pio_token");
  show("auth");
}

$("#signupForm").addEventListener("submit", async e => {
  e.preventDefault();
  const form = e.target, d = Object.fromEntries(new FormData(form));
  try {
    startSession(await api("/signup", "POST", d));
    form.reset();
    toast("Welcome to Pass It On!");
  } catch (err) {
    if (err.status === 409 && err.message.includes("RVCE email")) {
      authTab("signin");
      $("#signinForm [name=email]").value = d.email;
    }
    toast(err.message);
  }
});
$("#signinForm").addEventListener("submit", async e => {
  e.preventDefault();
  const form = e.target;
  try {
    const data = await api("/signin", "POST", Object.fromEntries(new FormData(form)));
    form.reset();
    startSession(data);
    toast("Welcome back, " + data.user.name.split(" ")[0] + ".");
  } catch (err) { toast(err.message); }
});
$("#signoutBtn").addEventListener("click", () => { authTab("signin"); endSession(); toast("Signed out."); });

/* ---------- selling ---------- */
function shrinkImage(file, max = 500) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = img.width * k; c.height = img.height * k;
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.75));
    };
    img.onerror = () => reject(new Error("That file isn't a usable image."));
    img.src = URL.createObjectURL(file);
  });
}
let photoData = "";
$("#photoInput").addEventListener("change", run(async e => {
  const f = e.target.files[0];
  if (!f) return;
  photoData = await shrinkImage(f);
  const p = $("#photoPreview");
  p.src = photoData; p.hidden = false;
}));
radioChips($("#sellChips"), "sellCat", CATEGORIES.map(c => [c, catIcon(c) + " " + c, catClass(c)]));
$("#bundleToggle").addEventListener("change", e => { $("#bundleBox").hidden = !e.target.checked; });

$("#sellForm").addEventListener("submit", run(async e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  await api("/listings", "POST", {
    item: d.item, category: picked("sellCat"), price: Number(d.price), condition: d.condition,
    photo: photoData, bundle: $("#bundleToggle").checked ? lines(d.bundle) : [],
  });
  e.target.reset(); $("#photoPreview").hidden = true; photoData = ""; $("#bundleBox").hidden = true;
  await renderMine();
  toast("Item listed.");
}));

function itemCard(l, withContact = false, action = null) {
  const card = el("article", "card item " + catClass(l.category));
  if (l.photo) { const img = el("img"); img.src = l.photo; img.alt = l.item; card.append(img); }
  else card.append(el("div", "ph", catIcon(l.category)));
  const body = el("div", "body");
  body.append(
    el("span", "name", l.item),
    el("span", "price" + (l.price === 0 ? " free" : ""), l.price === 0 ? "FREE 🎉" : rupees(l.price)),
    el("span", "meta", l.category + " · " + l.condition)
  );
  if (l.bundle && l.bundle.length) body.append(el("span", "tag", "🎁 Kit: " + l.bundle.join(", ")));
  if (withContact && l.seller) body.append(studentInfoEl(l.seller));
  if (action) {
    if (l.seller) body.append(studentInfoEl(l.seller));
    const button = el("button", "btn request-action", action.label);
    button.type = "button";
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await action.run();
        button.textContent = "✅ Request sent";
      } catch (error) {
        toast(error.message);
        button.disabled = false;
      }
    });
    body.append(button);
  }
  card.append(body);
  return card;
}
async function renderMine() {
  const box = $("#myListings");
  const { listings } = await api("/listings/mine");
  box.replaceChildren();
  if (!listings.length) return box.append(el("p", "empty", "Nothing listed yet. Your items will show up here."));
  listings.forEach(l => {
    const c = itemCard(l);
    const buyers = (l.buyRequests || []).filter(request => request.buyer?.id);
    if (buyers.length) {
      const sold = el("button", "btn ghost small", "Sold - remove from listings");
      sold.type = "button";
      sold.addEventListener("click", run(async () => {
        let selected = buyers[0];
        if (buyers.length > 1) {
          const options = buyers.map((request, index) =>
            `${index + 1}. ${request.buyer.name} (${request.buyer.year}, ${request.buyer.branch})`).join("\n");
          const answer = window.prompt(`Which buyer purchased ${l.item}?\n${options}\nEnter a number:`, "1");
          if (answer === null) return;
          const choice = Number(answer) - 1;
          if (!Number.isInteger(choice) || choice < 0 || choice >= buyers.length) {
            toast("Enter a number from the buyer list.");
            return;
          }
          selected = buyers[choice];
        }
        const buyer = selected.buyer;
        if (!window.confirm(`Confirm ${l.item} was sold to ${buyer.name} (${buyer.year}, ${buyer.branch})? The listing will be permanently removed.`)) return;
        await api("/listings/" + l.id + "/sold", "POST", { buyerId: buyer.id });
        await renderMine();
        toast("Sale recorded and listing removed.");
      }));
      c.querySelector(".body").append(sold);
    }
    const del = el("button", "btn ghost small", "Remove");
    del.onclick = run(async () => { await api("/listings/" + l.id, "DELETE"); await renderMine(); });
    c.querySelector(".body").append(del);
    box.append(c);
  });
}

/* ---------- home: browse with category + free filters ---------- */
let homeCat = "All", freeOnly = false;
function renderChips() {
  const box = $("#homeChips");
  box.replaceChildren();
  const add = (label, active, fn, cls = "") => {
    const b = el("button", "chip " + cls + (active ? " active" : ""), label);
    b.type = "button"; b.onclick = run(fn); box.append(b);
  };
  add("🌈 All", homeCat === "All", () => { homeCat = "All"; return renderHome(); });
  CATEGORIES.forEach(c => add(catIcon(c) + " " + c, homeCat === c, () => { homeCat = c; return renderHome(); }, catClass(c)));
  add("🎉 Free only", freeOnly, () => { freeOnly = !freeOnly; return renderHome(); }, "c-lab");
}
async function renderHome() {
  renderChips();
  const params = new URLSearchParams();
  if (homeCat !== "All") params.set("category", homeCat);
  if (freeOnly) params.set("free", "1");
  const { listings } = await api("/listings?" + params);
  const box = $("#recent");
  box.replaceChildren();
  if (!listings.length) return box.append(el("p", "empty", "Nothing here yet. Try another category or list something yourself."));
  listings.forEach(l => box.append(itemCard(l)));
}

/* ---------- buying: items + budget (+ optional category) ---------- */
radioChips($("#buyChips"), "buyCat", [["", "🌈 Any", ""], ...CATEGORIES.map(c => [c, catIcon(c) + " " + c, catClass(c)])]);
$("#starterBtn").addEventListener("click", () => {
  $("#buyForm [name=items]").value = STARTER_KIT.join("\n");
  toast("Starter list added. Edit it however you like.");
});

$("#buyForm").addEventListener("submit", run(async e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  const r = await api("/match", "POST", { items: lines(d.items), budget: Number(d.budget), category: picked("buyCat") });
  const out = $("#buyResults");
  out.replaceChildren();

  r.groups.forEach(g => {
    const group = el("div", "match-group");
    group.append(el("h3", "", g.item));
    if (!g.matches.length) group.append(el("p", "empty", "No matching item in your listings. Other students' listings are hidden."));
    else {
      const grid = el("div", "grid");
      g.matches.forEach(m => grid.append(itemCard(m, false, m.mine ? null : {
        label: "🛍️ Buy",
        run: async () => {
          const result = await api("/listings/" + m.id + "/buy", "POST", {});
          toast(result.alreadyRequested
            ? "You've already requested a phone exchange. Check Alerts for updates."
            : "Purchase and phone-exchange request sent. The seller must approve before numbers are shared.");
        },
      })));
      group.append(grid);
    }
    out.append(group);
  });

  const sum = el("div", "card summary" + (r.fits ? " ok" : ""));
  sum.append(el("strong", "", `Cheapest combination: ₹${r.total} of your ₹${r.budget} budget.`));
  sum.append(el("p", "meta", r.fits
    ? "Only your own listings are shown; other students' listings are hidden."
    : `That's ₹${r.total - r.budget} over budget. Try raising it or asking sellers to lower the price.`));
  if (r.missing.length) sum.append(el("p", "meta", "Not found yet: " + r.missing.join(", ") + ". Use “Save as alert” to hear when they're listed."));
  out.prepend(sum);
}));

/* ---------- wishlist alerts ---------- */
$("#saveAlert").addEventListener("click", run(async () => {
  const f = $("#buyForm");
  if (!lines(f.items.value).length || f.budget.value === "") return toast("Add your items and budget first.");
  await api("/wishlists", "POST", { items: lines(f.items.value), budget: Number(f.budget.value), category: picked("buyCat") });
  toast("Saved. We'll alert you when a match is listed.");
}));
async function updateBadge() {
  const { notifications } = await api("/notifications");
  const n = notifications.filter(x => !x.read).length;
  const b = $("#alertBadge");
  b.textContent = n; b.hidden = n === 0;
}
async function renderNotifications() {
  const { notifications } = await api("/notifications");
  const box = $("#alertList");
  box.replaceChildren();
  if (!notifications.length) box.append(el("p", "empty", "No alerts yet. Save a list on the Buy page and we'll watch for matches."));
  notifications.forEach(n => {
    const c = el("div", "card note" + (n.read ? "" : " unread"));
    c.append(el("strong", "", n.text), studentInfoEl(n.actor));
    if (n.request) {
      const requestMessage = n.request.canRespond
        ? `Phone-number exchange requested for this ${n.request.type === "buy" ? "purchase" : "borrow request"}. Approve to share your number with ${n.actor.name} and receive theirs.`
        : `Phone exchange: ${n.request.status}`;
      c.append(el("span", "meta", requestMessage));
      if (n.request.canRespond) {
        const actions = el("div", "actions");
        const approve = el("button", "btn small", "Approve phone exchange");
        approve.type = "button";
        approve.addEventListener("click", run(async () => {
          await api("/contact-requests/" + n.request.id + "/respond", "POST", { decision: "approve" });
          await renderNotifications();
          await updateBadge();
          toast("Approved. Both of you can now see each other's numbers.");
        }));
        const decline = el("button", "btn ghost small", "Decline");
        decline.type = "button";
        decline.addEventListener("click", run(async () => {
          await api("/contact-requests/" + n.request.id + "/respond", "POST", { decision: "decline" });
          await renderNotifications();
          await updateBadge();
          toast("Phone exchange declined. Their number remains private.");
        }));
        actions.append(approve, decline);
        c.append(actions);
      }
    }
    if (n.canRequestContact) {
      const request = el("button", "btn small", "Request phone exchange");
      request.type = "button";
      request.addEventListener("click", run(async () => {
        await api("/notifications/" + n.id + "/contact-request", "POST", {});
        await renderNotifications();
        await updateBadge();
        toast("Request sent. Their number stays private until they approve.");
      }));
      c.append(request);
    }
    if (n.contact) c.append(approvedContactEl(n.contact));
    box.append(c);
  });
  if (notifications.some(n => !n.read)) { await api("/notifications/read", "POST", {}); $("#alertBadge").hidden = true; }
}

async function renderAlerts() {
  await renderNotifications();
  const { wishlists } = await api("/wishlists");
  const wl = $("#wishList");
  wl.replaceChildren();
  if (!wishlists.length) wl.append(el("p", "empty", "No saved lists."));
  wishlists.forEach(w => {
    const c = el("div", "card note");
    c.append(el("strong", "", w.items.join(", ")), el("p", "meta", `Budget ₹${w.budget}${w.category ? " · " + w.category : ""}`));
    const del = el("button", "btn ghost small", "Delete");
    del.onclick = run(async () => { await api("/wishlists/" + w.id, "DELETE"); await renderAlerts(); });
    c.append(del); wl.append(c);
  });
}

/* ---------- borrow / lend ---------- */
let mode = "need";
$$("[data-mode]").forEach(t => t.addEventListener("click", () => {
  mode = t.dataset.mode;
  $$("[data-mode]").forEach(x => x.classList.toggle("active", x === t));
  $("#borrowSubmit").textContent = mode === "need" ? "🚨 Request to borrow" : "🤝 Offer to lend";
  $("#borrowResults").replaceChildren();
}));
$("#borrowForm").addEventListener("submit", run(async e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  const { matches, created, contactRequestsSent } = await api("/borrow", "POST", { type: mode, ...d });
  const out = $("#borrowResults");
  out.replaceChildren(el("h3", "", mode === "need" ? "People who can lend" : "People who need this"));
  if (!matches.length) {
    out.append(el("p", "empty", "No match yet. Your post is saved. Submit again later to check for new matches."));
    return toast(mode === "need"
      ? "Borrow request posted. A matching lender can be contacted from Alerts."
      : "Lending offer posted.");
  }
  if (mode === "need" && contactRequestsSent) toast("Urgent phone-exchange request sent to matching lenders. They must approve before numbers are shared.");
  else if (!created) toast("This request was already posted; no duplicate notification was sent.");
  else if (mode === "offer") toast("Lending offer sent. Borrowers can request a phone exchange from Alerts.");
  matches.forEach(m => {
    const c = el("div", "card note");
    c.append(el("strong", "", `${m.item} · ${m.from}–${m.to}`), studentInfoEl(m.user));
    out.append(c);
  });
}));

setInterval(() => {
  if (!me) return;
  run(updateBadge)();
  if ($("#alerts").classList.contains("active")) run(renderNotifications)();
}, 15000);

/* ---------- start: restore the session from the saved token, if it is still valid ---------- */
(async () => {
  authTab("signup");
  if (token) { try { me = (await api("/me")).user; } catch { token = null; localStorage.removeItem("pio_token"); } }
  show(me ? "home" : "auth");
})();
