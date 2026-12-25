// Draws one PNG ticket per guest in the browser. Nothing is uploaded.
const T_W = 1080, T_H = 2330;
const SERIF = '"Songti SC", "STSong", "Noto Serif SC", "Noto Serif CJK SC", "SimSun", serif';
const SANS = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Noto Sans CJK SC", sans-serif';

// Shrinks text until it fits, then draws it centred.
function fitText(c, text, y, size, weight, family, maxWidth) {
  do { c.font = `${weight} ${size}px ${family}`; size -= 2; } while (c.measureText(text).width > maxWidth && size > 20);
  c.fillText(text, T_W / 2, y);
}

// Splits a title at the space that gives the most even pair of lines.
function splitTitle(c, title) {
  const words = title.trim().split(/\s+/);
  if (words.length < 2) return [title.trim(), ""];
  c.font = `700 100px ${SERIF}`;
  const pairs = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(" "), words.slice(i + 1).join(" ")]);
  const widest = (p) => Math.max(...p.map((t) => c.measureText(t).width));
  return pairs.reduce((best, p) => (widest(p) < widest(best) ? p : best));
}

// Doors open 30 minutes before the start time in the events table.
function entryNotice(ev) {
  return [
    [`${clockText(ev.start_time, -30)} 开始入场，${clockText(ev.start_time)} 准时开演。`, "开演后停止入场，敬请提前到场。"],
    ["场内请勿携带食品、含糖饮料、茶及咖啡，饮用水除外。"],
  ];
}

function drawTicket(ev, guest, logo) {
  const canvas = document.createElement("canvas");
  canvas.width = T_W; canvas.height = T_H;
  const c = canvas.getContext("2d");

  const sky = c.createLinearGradient(0, 0, 0, T_H);
  sky.addColorStop(0, "#00020f"); sky.addColorStop(0.3, "#00020f"); sky.addColorStop(0.55, "#12265a"); sky.addColorStop(1, "#060f2c");
  c.fillStyle = sky; c.fillRect(0, 0, T_W, T_H);

  // The logo's own dark background matches the sky, so it needs no frame.
  c.globalCompositeOperation = "lighten";
  c.drawImage(logo, 70, 120, 884, 720, 150, 24, 780, 635);
  c.globalCompositeOperation = "source-over";

  c.textAlign = "center"; c.textBaseline = "alphabetic";
  const [line1, line2] = splitTitle(c, ev.title);
  c.fillStyle = "#fff6df";
  if (line2) {
    fitText(c, line1, 740, 76, 700, SERIF, 920);
    c.fillStyle = "#f6cf78";
    fitText(c, line2, 868, 118, 700, SERIF, 920);
  } else fitText(c, line1, 820, 118, 700, SERIF, 920);

  // Guest panel
  c.fillStyle = "#fffaf0";
  c.beginPath(); c.roundRect(70, 920, T_W - 140, 880, 36); c.fill();
  // The coloured label shows the seating group if there is one, else the inviter.
  const invite = guest.invited_by ? `邀请人：${guest.invited_by}` : "";
  const label = guest.seating_group || invite;
  const extraLine = guest.seating_group && invite;
  c.fillStyle = "#14295a";
  fitText(c, guest.participant_name, extraLine ? 1003 : 1035, extraLine ? 68 : 84, 700, SERIF, 820);
  if (extraLine) fitText(c, invite, 1056, 36, 500, SANS, 820);
  if (label) {
    c.font = `700 46px ${SANS}`;
    const w = Math.min(820, c.measureText(label).width + 90);
    c.fillStyle = groupColor(groupOf(guest));
    c.beginPath(); c.roundRect((T_W - w) / 2, 1075, w, 80, 40); c.fill();
    c.fillStyle = "#101a38";
    fitText(c, label, 1132, 46, 700, SANS, w - 50);
  }

  const qr = qrcode(0, "M");
  qr.addData(guest.qr_checkin_url); qr.make();
  const n = qr.getModuleCount(), cell = Math.floor(530 / n), size = cell * n;
  const x0 = Math.round((T_W - size) / 2), y0 = 1190 + Math.round((530 - size) / 2);
  c.fillStyle = "#ffffff"; c.fillRect(x0 - cell * 4, y0 - cell * 2, size + cell * 8, size + cell * 4);
  c.fillStyle = "#000000";
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) c.fillRect(x0 + k * cell, y0 + r * cell, cell, cell);
  c.fillStyle = "#4a5678";
  fitText(c, "入场时请出示此二维码", 1772, 32, 500, SANS, 820);

  c.fillStyle = "#fff6df";
  fitText(c, `${eventDateText(ev)}  ${eventTimeText(ev)}`, 1888, 44, 600, SANS, 920);
  fitText(c, ev.location_name, 1952, 38, 500, SANS, 920);
  c.fillStyle = "#c9d3ee";
  fitText(c, ev.location_address, 2004, 30, 400, SANS, 920);

  // Entry notice
  c.strokeStyle = "rgba(246, 207, 120, 0.5)"; c.lineWidth = 2;
  c.beginPath(); c.moveTo(90, 2046); c.lineTo(T_W - 90, 2046); c.stroke();
  c.fillStyle = "#f6cf78";
  fitText(c, "入场须知", 2104, 38, 700, SANS, 920);
  c.fillStyle = "#fff6df";
  c.textAlign = "left";
  c.font = `400 34px ${SANS}`;
  let y = 2162;
  entryNotice(ev).forEach((lines, i) => {
    c.fillText(`${i + 1}.`, 90, y);
    lines.forEach((line) => { c.fillText(line, 134, y, T_W - 134 - 70); y += 50; });
    y += 6;
  });
  return canvas;
}

const pngOf = (canvas) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("PNG"))), "image/png"));

async function startTickets() {
  await loadGuests();
  const logo = new Image();
  logo.src = "images/logo.jpg";
  await logo.decode();
  const used = new Set();
  const items = guests.map((g) => {
    const base = `${groupOf(g)}_${g.participant_name}`.replace(/[\\/:*?"<>|\s]+/g, "_");
    let file = base, i = 2;
    while (used.has(file)) file = `${base}_${i++}`;
    used.add(file);
    return { guest: g, file: file + ".png", canvas: drawTicket(activeEvent, g, logo) };
  });
  const ungrouped = guests.filter((g) => groupOf(g) === NO_GROUP).length;
  $("ticketCount").textContent = `共 ${items.length} 张` + (ungrouped ? `，其中 ${ungrouped} 位嘉宾还没有邀请人或组别` : "");
  $("zipBtn").disabled = !items.length;
  $("ticketGrid").replaceChildren(...items.map((it) => {
    const save = el("button", { className: "btn", type: "button", textContent: "下载 " + it.guest.participant_name });
    save.onclick = () => busy(save, async () => saveFile(await pngOf(it.canvas), it.file));
    it.canvas.setAttribute("role", "img");
    it.canvas.setAttribute("aria-label", it.guest.participant_name + " 的门票");
    return el("div", { className: "ticket" }, it.canvas, save);
  }));
  $("zipBtn").onclick = () => busy($("zipBtn"), async () => {
    const zip = new JSZip();
    for (const it of items) zip.file(it.file, await pngOf(it.canvas));
    saveFile(await zip.generateAsync({ type: "blob" }), `门票_${activeEvent.start_date}.zip`);
  });
}
