// Stars Bay ticketing. Supabase stores the data; its rules decide who can do what.
// The key below is meant to be public. Never put a service_role key here.
const SUPABASE_URL = "https://gmvulstojuiggxstomcq.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdtdnVsc3RvanVpZ2d4c3RvbWNxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjcxOTExOTMsImV4cCI6MjA4Mjc2NzE5M30.b8bXDljJkrOlQV8xEgMhGXvHOFq18V1s74Gc2vmqTew";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const PAGE = document.body.dataset.page;
const REFRESH_MS = 5000;
const NO_GROUP = "未分组";
const GUEST_TYPES = ["嘉宾", "VIP"]; // the only types used from 2027 on
const VIP_GROUP = "VIP 前排";
const $ = (id) => document.getElementById(id);

let role = null;
let activeEvent = null;
let guests = [];

// ===== Small helpers =====
function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter((k) => k !== null && k !== undefined));
  return node;
}

function say(text, kind = "") {
  $("message").hidden = !text;
  $("message").textContent = text || "";
  $("message").className = `status ${kind}`;
}

function explain(error) {
  const m = error?.message || String(error);
  if (/Invalid login credentials/i.test(m)) return "邮箱或密码不正确。这里要用网站登录账号，不是 Supabase 后台账号。";
  if (/ADMIN_ONLY/.test(m)) return "只有管理员可以撤销检票。";
  if (/NOT_STAFF/.test(m)) return "这个账号没有检票权限，请联系管理员。";
  if (/NOT_FOUND/.test(m)) return "找不到这张门票。请核对是否为本次活动的门票。";
  if (/NOT_CHECKED_IN/.test(m)) return "这位嘉宾还没有检票，不能入座。";
  if (/fetch|network|load failed/i.test(m)) return "网络连接失败，刚才的操作可能没有保存。请检查网络后再试。";
  if (/duplicate key/i.test(m)) return "这位嘉宾已经在本次名单里。";
  if (/row-level security/i.test(m)) return "只有管理员可以修改嘉宾。";
  return "出错了：" + m;
}

async function must(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// Runs a button's work once at a time and shows any error.
async function busy(button, work) {
  if (button.disabled) return;
  button.disabled = true;
  try { await work(); } catch (e) { say(explain(e), "error"); } finally { button.disabled = false; }
}

const clock = (ts) => ts ? new Date(ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }) : "";
// A guest with no seating group is grouped with the person who invited them.
const groupOf = (g) => g.seating_group || g.invited_by || NO_GROUP;
const byText = (a, b) => a.localeCompare(b, "zh-CN", { numeric: true });

// Sorts Chinese and English names together by first letter: 查理 (C), Irene (I), 玛依拉 (M).
const pinyin = new Intl.Collator("zh-CN-u-co-pinyin", { numeric: true, sensitivity: "base" });
const LETTERS = "ABCDEFGHJKLMNOPQRSTWXYZ";
const FIRST_CHARS = "阿八嚓哒妸发旮哈讥咔垃痳拏噢妑七呥扨它穵夕丫帀"; // first character of each letter in pinyin order
function initial(text) {
  const ch = (text || "").trim().charAt(0);
  if (/[a-z]/i.test(ch)) return ch.toUpperCase();
  if (!/[\u4e00-\u9fff]/.test(ch)) return "~"; // blanks and symbols go last
  let i = LETTERS.length - 1;
  while (i > 0 && pinyin.compare(ch, FIRST_CHARS[i]) < 0) i--;
  return LETTERS[i];
}
const byInitial = (a, b) => {
  const x = initial(a), y = initial(b);
  return x < y ? -1 : x > y ? 1 : pinyin.compare(a || "", b || "");
};

function eventDateText(ev) {
  const [y, m, d] = ev.start_date.split("-").map(Number);
  const day = "日一二三四五六"[new Date(y, m - 1, d).getDay()];
  return `${y}年${m}月${d}日 星期${day}`;
}
function eventTimeText(ev) {
  return `${clockText(ev.start_time)} 开演`;
}
// "15:00" becomes "下午 3:00". The second value moves the time, e.g. -30 minutes.
function clockText(time, addMinutes = 0) {
  const [h, m] = time.split(":").map(Number);
  const total = (h * 60 + m + addMinutes + 1440) % 1440;
  const hour = Math.floor(total / 60);
  const part = hour < 12 ? "上午" : hour < 18 ? "下午" : "晚上";
  return `${part} ${hour % 12 || 12}:${String(total % 60).padStart(2, "0")}`;
}

// Label colours, matched to the printed tickets. Each inviter's colour is fixed, so adding
// someone new never changes the others. Names are stored as short codes because this file is public.
const VIP_COLOR = "#f2b84b";
const FIXED_COLORS = { "3n8li": "#58c4dd", "3a5wy2": "#f57b6c", "3nad9": "#8fd16f", "3qqjn": "#c79bf2", "3kb81c": "#f59ac0", "3n9i37": "#6fa8ff", "131j5fi": "#d8c37a", "tnsqx3": "#e4f04a", "2kkhm5": "#2fd9b4", "3r9c0": "#e3e8f2", "3ef8sw": "#e86be0" };
const NEW_COLORS = ["#ffd2b3", "#a8f0e4"]; // next inviters, in the order they are added
const nameCode = (s) => { let x = 5381; for (const c of s) x = ((x * 33) ^ c.codePointAt(0)) >>> 0; return x.toString(36); };
const isVip = (name) => /^vip/i.test(name); // VIP groups are always listed first
function groupNames() {
  return [...new Set(guests.map(groupOf))].sort((a, b) => isVip(b) - isVip(a) || (a === NO_GROUP) - (b === NO_GROUP) || byText(a, b));
}
function groupColor(name) {
  if (name === NO_GROUP) return "#aab2c5";
  if (isVip(name)) return VIP_COLOR;
  if (FIXED_COLORS[nameCode(name)]) return FIXED_COLORS[nameCode(name)];
  const added = (n) => guests.filter((g) => groupOf(g) === n).map((g) => g.created_at).sort()[0];
  const newcomers = groupNames().filter((n) => n !== NO_GROUP && !isVip(n) && !FIXED_COLORS[nameCode(n)])
    .sort((a, b) => added(a).localeCompare(added(b)));
  return NEW_COLORS[newcomers.indexOf(name) % NEW_COLORS.length];
}
function groupTag(name) {
  const tag = el("span", { className: "group-tag", textContent: name });
  tag.style.setProperty("--g", groupColor(name));
  return tag;
}

// ===== Data =====
async function loadEvent() {
  const rows = await must(db.from("events")
    .select("id, title, start_date, start_time, end_time, location_name, location_address")
    .eq("is_active", true).order("created_at", { ascending: false }).limit(1));
  if (!rows.length) throw new Error("没有进行中的活动。请在 events 表里把本次活动设为 is_active。");
  activeEvent = rows[0];
  if ($("eventTitle")) $("eventTitle").textContent = activeEvent.title;
  if ($("eventMeta")) {
    $("eventMeta").textContent = [eventDateText(activeEvent), eventTimeText(activeEvent), activeEvent.location_name].join(" · ");
  }
}

async function loadGuests() {
  guests = await must(db.from("event_participants")
    .select("id, created_at, participant_id, participant_name, invited_by, seating_group, seat_label, seated_at, checked_in, checked_in_at, qr_token, qr_checkin_url")
    .eq("event_id", activeEvent.id));
  guests.sort((a, b) => byText(a.participant_name, b.participant_name));
}

// ===== Dashboard: arrivals and seating =====
const seatDrafts = new Map(); // seat text typed but not saved yet

function guestStatus(g) {
  if (g.seated_at) return "已入座" + (g.seat_label ? " · " + g.seat_label : "");
  if (g.checked_in) return "已到 " + clock(g.checked_in_at);
  return "未到";
}

function renderDashboard() {
  const arrived = guests.filter((g) => g.checked_in);
  const waiting = arrived.filter((g) => !g.seated_at).sort((a, b) => isVip(groupOf(b)) - isVip(groupOf(a)) || a.checked_in_at.localeCompare(b.checked_in_at));
  $("statTotal").textContent = guests.length;
  $("statChecked").textContent = arrived.length;
  $("statSeated").textContent = arrived.length - waiting.length;
  $("queueCount").textContent = waiting.length;

  // Do not redraw the queue while someone is typing a seat in it.
  if (!$("queue").contains(document.activeElement) || document.activeElement.tagName !== "INPUT") {
    $("queue").replaceChildren(...(waiting.length ? waiting.map(queueRow) : [el("p", { className: "muted", textContent: "目前没有人在等。" })]));
  }

  $("groups").replaceChildren(...groupNames().map((name) => {
    const members = guests.filter((g) => groupOf(g) === name);
    const box = el("div", { className: "group-box" },
      groupTag(name),
      el("strong", { textContent: `${members.filter((g) => g.checked_in).length} / ${members.length} 已到` }),
      el("span", { className: "muted", textContent: `${members.filter((g) => g.seated_at).length} 人入座` }));
    return box;
  }));
  renderGuestList();
}

function queueRow(g) {
  const seat = el("input", { placeholder: "座位（可不填）", maxLength: 40, value: seatDrafts.get(g.id) || "" });
  seat.setAttribute("aria-label", `${g.participant_name} 的座位`);
  seat.oninput = () => seatDrafts.set(g.id, seat.value);
  const done = el("button", { className: "btn primary", type: "button", textContent: "入座" });
  done.onclick = () => busy(done, async () => {
    await must(db.rpc("set_guest_seated", { p_id: g.id, p_seated: true, p_seat: seat.value }));
    seatDrafts.delete(g.id);
    seat.blur();
    await refreshDashboard();
  });
  seat.onkeydown = (e) => { if (e.key === "Enter") done.click(); };
  return el("div", { className: "queue-row" },
    el("div", { className: "who" }, groupTag(groupOf(g)), el("strong", { textContent: g.participant_name }),
      el("span", { className: "muted", textContent: clock(g.checked_in_at) + " 到" })),
    seat, done);
}

function renderGuestList() {
  const f = $("search").value.trim().toLowerCase();
  const list = guests
    .filter((g) => !f || [g.participant_name, groupOf(g), g.invited_by].some((t) => (t || "").toLowerCase().includes(f)))
    .sort((a, b) => byInitial(a.invited_by, b.invited_by) || byInitial(a.participant_name, b.participant_name));
  $("guestList").replaceChildren(...list.map((g) => {
    let action;
    if (g.seated_at) {
      action = el("button", { className: "btn ghost", type: "button", textContent: "改座位" });
      action.onclick = () => busy(action, async () => {
        await must(db.rpc("set_guest_seated", { p_id: g.id, p_seated: false }));
        if (g.seat_label) seatDrafts.set(g.id, g.seat_label);
        await refreshDashboard();
      });
    } else {
      action = el("a", { className: "btn ghost", href: "checkin.html?t=" + encodeURIComponent(g.qr_token), textContent: g.checked_in ? "查看" : "检票" });
    }
    return el("div", { className: "guest-row" + (g.checked_in ? " here" : "") },
      el("div", { className: "who" }, groupTag(groupOf(g)), el("strong", { textContent: g.participant_name }),
        g.seating_group && g.invited_by ? el("span", { className: "muted", textContent: "邀请人：" + g.invited_by }) : null),
      el("span", { className: "muted", textContent: guestStatus(g) }), action);
  }));
  if (!list.length) $("guestList").append(el("p", { className: "muted", textContent: guests.length ? "没有找到。" : "还没有嘉宾。" }));
}

let refreshing = false;
async function refreshDashboard() {
  await loadGuests();
  renderDashboard();
  $("updatedAt").textContent = "自动更新，最近一次 " + new Date().toLocaleTimeString("zh-CN", { hour12: false });
}
async function pollDashboard() {
  if (document.hidden || refreshing) return;
  refreshing = true;
  try {
    await refreshDashboard();
    if ($("message").dataset.poll) { say(""); delete $("message").dataset.poll; }
  } catch (e) {
    say("无法更新，下面可能是旧数据。" + explain(e), "error");
    $("message").dataset.poll = "1";
  } finally { refreshing = false; }
}

async function startDashboard() {
  await refreshDashboard();
  $("search").addEventListener("input", renderGuestList);
  setInterval(pollDashboard, REFRESH_MS);
  document.addEventListener("visibilitychange", pollDashboard);
}

// ===== Check-in: opened by scanning a ticket =====
let fitName = () => {};
async function startCheckin() {
  const token = (new URLSearchParams(location.search).get("t") || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(token)) throw new Error("NOT_FOUND");

  async function draw(note) {
    await loadGuests();
    const g = guests.find((x) => x.qr_token === token);
    if (!g) throw new Error("NOT_FOUND");
    const name = groupOf(g);
    $("gName").textContent = g.participant_name;
    // Guest name first and largest; the inviter (or VIP group) is a small label under it.
    $("gGroup").textContent = g.seating_group || (g.invited_by ? "邀请人：" + g.invited_by : NO_GROUP);
    $("gLabel").textContent = g.seating_group && g.invited_by ? "邀请人：" + g.invited_by : "";
    $("gGroup").style.setProperty("--g", groupColor(name));
    $("confirmBtn").hidden = g.checked_in;
    $("undoBtn").hidden = !g.checked_in || role !== "admin"; // the database refuses it for staff too
    const state = $("gState");
    if (note === "ok") { state.textContent = "检票成功，请带到该组入座。"; state.className = "status success"; }
    else if (g.checked_in) {
      state.textContent = `这张票已在 ${clock(g.checked_in_at)} 检过。` + (g.seated_at ? guestStatus(g) + "。" : "")
        + (role === "admin" ? "" : "如需撤销，请联系管理员。");
      state.className = "status warn";
    } else { state.textContent = "尚未检票"; state.className = "status"; }
  }

  // Uses the largest size that keeps the name on one line. Very long names wrap.
  fitName = () => {
    const box = $("gName"), text = document.createRange();
    text.selectNodeContents(box);
    const tooWide = () => text.getBoundingClientRect().width > box.clientWidth - 32;
    let size = 88;
    box.style.whiteSpace = "nowrap";
    do { box.style.fontSize = size + "px"; size -= 4; } while (tooWide() && size >= 40);
    if (tooWide()) box.style.whiteSpace = "normal";
  };
  window.addEventListener("resize", fitName);

  $("confirmBtn").onclick = () => busy($("confirmBtn"), async () => {
    say("");
    const result = await must(db.rpc("check_in_guest", { p_qr_token: token }));
    await draw(result.already ? "" : "ok");
  });
  $("undoBtn").onclick = () => busy($("undoBtn"), async () => {
    if (!confirm("撤销这位嘉宾的检票和入座记录？")) return;
    say("");
    await must(db.rpc("undo_check_in_guest", { p_qr_token: token }));
    await draw();
  });
  await draw();
}

// ===== Admin: guests =====
async function startAdmin() {
  let people = [];
  const picked = new Set();
  const clean = (s) => s.trim().replace(/\s+/g, " ") || null;

  $("nType").replaceChildren(...GUEST_TYPES.map((v) => el("option", { value: v, textContent: v })));

  async function reload() {
    await loadGuests();
    people = await must(db.from("participants").select("id, full_name, participant_type").eq("is_active", true).order("full_name"));
    render();
  }

  function renderPicker() {
    const already = new Set(guests.map((g) => g.participant_id));
    const f = $("pSearch").value.trim().toLowerCase();
    const list = people.filter((p) => !already.has(p.id) && (!f || p.full_name.toLowerCase().includes(f)));
    $("pList").replaceChildren(...list.map((p) => {
      const box = el("input", { type: "checkbox", checked: picked.has(p.id) });
      box.onchange = () => { box.checked ? picked.add(p.id) : picked.delete(p.id); countPicked(); };
      return el("label", { className: "pick" }, box, p.full_name, el("span", { className: "muted", textContent: p.participant_type }));
    }));
    if (!list.length) $("pList").append(el("p", { className: "muted", textContent: "没有可添加的人。" }));
    countPicked();
  }
  function countPicked() {
    $("addBtn").disabled = !picked.size;
    $("addBtn").textContent = picked.size ? `添加所选 ${picked.size} 人` : "添加所选";
  }

  function render() {
    $("guestCount").textContent = guests.length;
    $("groupOptions").replaceChildren(...[...new Set(guests.map((g) => g.seating_group).filter(Boolean))].map((n) => el("option", { value: n })));
    $("inviterOptions").replaceChildren(...[...new Set(guests.map((g) => g.invited_by).filter(Boolean))].map((n) => el("option", { value: n })));
    const sorted = [...guests].sort((a, b) => byText(groupOf(a), groupOf(b)) || byText(a.participant_name, b.participant_name));
    $("eList").replaceChildren(...sorted.map((g) => {
      const field = (column, label, list) => {
        const input = el("input", { value: g[column] || "", maxLength: 30, placeholder: label });
        input.setAttribute("list", list);
        input.setAttribute("aria-label", `${g.participant_name} 的${label}`);
        input.onchange = () => busy(input, async () => {
          await must(db.from("event_participants").update({ [column]: clean(input.value) }).eq("id", g.id));
          await reload();
          say(`${g.participant_name} 的${label}已保存。门票图片不会自动更改，如有需要请在 Canva 里修改。`, "success");
        });
        return input;
      };
      const remove = el("button", { className: "btn ghost", type: "button", textContent: "移除" });
      remove.onclick = () => busy(remove, async () => {
        if (!confirm(`从本次名单移除 ${g.participant_name}？已发出的门票会失效。`)) return;
        await must(db.from("event_participants").delete().eq("id", g.id));
        await reload();
        say(`${g.participant_name} 已移除。`, "success");
      });
      return el("div", { className: "edit-row" }, el("strong", { textContent: g.participant_name }),
        field("invited_by", "邀请人", "inviterOptions"), field("seating_group", "组别", "groupOptions"), remove);
    }));
    renderPicker();
  }

  // Everyone added here is a guest for this event, whatever they were before.
  const asGuest = (p, inviter, group, type = GUEST_TYPES[0]) => ({
    event_id: activeEvent.id, participant_id: p.id, participant_name: p.full_name,
    participant_type: type, invited_by: clean(inviter), seating_group: clean(group) || (type === "VIP" ? VIP_GROUP : null),
  });

  $("newForm").onsubmit = (e) => {
    e.preventDefault();
    busy($("newBtn"), async () => {
      const name = $("nName").value.trim().replace(/\s+/g, " ");
      if (!name) return;
      if (people.some((p) => p.full_name === name) && !confirm(`往届名单里已有 ${name}。仍要当作另一个人添加吗？\n如果是同一个人，请取消，并从往届名单添加。`)) return;
      const [person] = await must(db.from("participants")
        .insert({ full_name: name, participant_type: $("nType").value }).select("id, full_name, participant_type"));
      await must(db.from("event_participants").insert(asGuest(person, $("nInviter").value, $("nGroup").value, $("nType").value)));
      $("nName").value = "";
      $("nName").focus();
      await reload();
      say(`${name} 已添加。`, "success");
    });
  };
  $("addBtn").onclick = async () => {
    await busy($("addBtn"), async () => {
      const rows = people.filter((p) => picked.has(p.id)).map((p) => asGuest(p, $("pInviter").value, $("pGroup").value));
      await must(db.from("event_participants").insert(rows));
      picked.clear();
      await reload();
      say(`已添加 ${rows.length} 人。`, "success");
    });
    countPicked();
  };
  $("pSearch").oninput = renderPicker;

  $("csvBtn").onclick = async () => {
    try {
      await loadGuests();
      // A leading = + - @ would run as a formula in Excel, so quote it.
      const cell = (v) => `"${String(v ?? "").replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
      const lines = [["组别", "邀请人", "姓名", "已检票", "检票时间", "座位", "入座时间"],
        ...guests.map((g) => [g.seating_group, g.invited_by, g.participant_name, g.checked_in ? "是" : "否", clock(g.checked_in_at), g.seat_label, clock(g.seated_at)])];
      saveFile(new Blob(["\ufeff" + lines.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }), `签到表_${activeEvent.start_date}.csv`);
    } catch (e) { say(explain(e), "error"); }
  };
  $("printBtn").onclick = () => {
    $("printArea").replaceChildren(el("h1", { textContent: activeEvent.title + " 备用签到名单" }),
      ...groupNames().map((n) => el("div", { className: "print-group" }, el("h2", { textContent: n }),
        ...guests.filter((g) => groupOf(g) === n).map((g) => el("div", { className: "print-row" }, el("span", { textContent: "□ 已到　" + g.participant_name }), el("span", { textContent: "座位 ________" }))))));
    window.print();
  };
  await reload();
}

function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ===== Sign-in and start =====
let started = false;
async function start() {
  if (started) return;
  const { data } = await db.auth.getSession();
  $("loginCard").hidden = !!data.session;
  $("logoutBtn").hidden = !data.session;
  if (!data.session) return;
  started = true;
  say("正在加载…");
  try {
    role = await must(db.rpc("my_event_role"));
    if (!role) throw new Error("NOT_STAFF");
    document.body.dataset.role = role;
    if (PAGE === "admin" && role !== "admin") throw new Error("row-level security");
    await loadEvent();
    await { dashboard: startDashboard, checkin: startCheckin, admin: startAdmin }[PAGE]();
    say("");
    $("content").hidden = false;
    fitName();
  } catch (e) {
    started = false;
    say(explain(e), "error");
  }
}

$("loginForm").onsubmit = (e) => {
  e.preventDefault();
  busy($("loginBtn"), async () => {
    say("正在登录…");
    await must(db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value }));
    $("password").value = "";
    await start();
  });
};
$("logoutBtn").onclick = async () => { await db.auth.signOut({ scope: "local" }); location.reload(); };
start();
