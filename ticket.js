// Draws one PNG ticket per guest in the browser. Nothing is uploaded.
// Layout, sizes and colours follow T's Canva design "星子湾2027新年演唱会电子票", page 2.
const T_W = 1290, T_H = 2796;
const SANS = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Noto Sans CJK SC", sans-serif';
// The design uses 华文行楷, which Canva licenses. Ma Shan Zheng is the closest open font.
const BRUSH = '"TicketBrush", cursive';
const CREAM = "#f6f0e0", MIST = "#b6c0d8", NAVY = "#0d1c48";

async function loadBrushFont() {
  const faces = [
    new FontFace("TicketBrush", 'url("vendor/fonts/ma-shan-zheng-chinese-simplified-400-normal.woff2")', { unicodeRange: "U+2E80-9FFF, U+F900-FAFF" }),
    new FontFace("TicketBrush", 'url("vendor/fonts/ma-shan-zheng-latin-400-normal.woff2")', { unicodeRange: "U+0000-024F" }),
  ];
  await Promise.all(faces.map(async (f) => document.fonts.add(await f.load())));
}

// Centred text. "middle" is the vertical centre of the line; the size shrinks until it fits.
function centred(c, text, middle, size, weight, family, color, maxWidth = 1090, spacing = 0, floor = 0) {
  do {
    c.font = `${weight} ${size}px ${family}`;
    c.letterSpacing = `${spacing}px`;
    size -= 2;
  } while (c.measureText(text).width > maxWidth && size > 20);
  c.textAlign = "center";
  c.fillStyle = color;
  let y = middle + (size + 2) * 0.37;
  if (floor) y = Math.min(y, floor - c.measureText(text).actualBoundingBoxDescent); // keep tails like "y" off the label
  c.fillText(text, T_W / 2 + spacing / 2, y);
  c.letterSpacing = "0px";
}

// Doors open 30 minutes before the start time in the events table.
function entryNotice(ev) {
  return [
    [`${clockText(ev.start_time, -30)} 开始入场，${clockText(ev.start_time)} 准时`, "开演。开演后停止入场，敬请提前到场。"],
    ["场内请勿携带食品、含糖饮料、茶及", "咖啡，饮用水除外。"],
  ];
}

function drawTicket(ev, guest, logo) {
  const canvas = document.createElement("canvas");
  canvas.width = T_W; canvas.height = T_H;
  const c = canvas.getContext("2d");
  c.textBaseline = "alphabetic";

  const sky = c.createLinearGradient(0, 0, 0, T_H);
  [[0, "#00000c"], [0.28, "#00000c"], [0.35, "#01031a"], [0.425, "#030d30"], [0.51, "#091949"], [0.56, "#0a1d52"],
    [0.66, "#08194a"], [0.77, "#07143f"], [0.88, "#040e34"], [1, "#02092a"]].forEach(([at, color]) => sky.addColorStop(at, color));
  c.fillStyle = sky; c.fillRect(0, 0, T_W, T_H);

  // The logo's own dark background matches the sky, so it needs no frame.
  c.globalCompositeOperation = "lighten";
  c.drawImage(logo, 141, 34, 1008, 1008);
  c.globalCompositeOperation = "source-over";

  centred(c, ev.title.trim().replace(/\s+/g, "  "), 931, 80, 700, SANS, "#f4cd76", 1130, 1.6);
  centred(c, `${eventDateText(ev)}  ${eventTimeText(ev)}`, 1067, 48, 600, SANS, MIST);
  centred(c, ev.location_name, 1129, 44, 600, SANS, MIST);
  centred(c, ev.location_address, 1187, 37, 400, SANS, MIST);

  centred(c, guest.participant_name, 1411, 176, 400, BRUSH, CREAM, 1090, 6, 1506);

  // One coloured label: the inviter, plus the group if there is one.
  const label = [guest.seating_group, guest.invited_by && `邀请人：${guest.invited_by}`].filter(Boolean).join("  ·  ");
  if (label) {
    c.font = `600 44px ${SANS}`;
    const w = Math.min(1090, c.measureText(label).width + 84);
    c.fillStyle = groupColor(groupOf(guest));
    c.beginPath(); c.roundRect((T_W - w) / 2, 1523, w, 80, 40); c.fill();
    centred(c, label, 1563, 44, 600, SANS, NAVY, w - 50);
  }

  // Low error correction keeps the squares as large as possible at this size.
  const qr = qrcode(0, "L");
  qr.addData(guest.qr_checkin_url); qr.make();
  const n = qr.getModuleCount(), cell = Math.floor(350 / (n + 6)), box = cell * (n + 6);
  const x0 = Math.round((T_W - box) / 2), y0 = 1622;
  c.fillStyle = "#ffffff"; c.fillRect(x0, y0, box, box);
  c.fillStyle = "#000000";
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) c.fillRect(x0 + (k + 3) * cell, y0 + (r + 3) * cell, cell, cell);
  centred(c, "入场时请出示此二维码", 2004, 28, 500, SANS, "#aab6d6");

  // Entry notice
  c.fillStyle = "rgba(0, 0, 0, 0.6)";
  c.beginPath(); c.roundRect(139, 2074, 1031, 545, 26); c.fill();
  c.fillStyle = CREAM;
  c.beginPath(); c.roundRect(129, 2066, 1031, 545, 26); c.fill();
  centred(c, "入场须知", 2159, 67, 700, SANS, "#05133c");
  c.textAlign = "left";
  c.fillStyle = "#194588";
  c.font = `500 48px ${SANS}`;
  let y = 2290;
  entryNotice(ev).forEach((lines, i) => {
    c.fillText(`${i + 1}.`, 210, y);
    lines.forEach((line) => { c.fillText(line, 257, y, 870); y += 76; });
  });
  return canvas;
}

const pngOf = (canvas) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("PNG"))), "image/png"));

async function startTickets() {
  await loadGuests();
  await loadBrushFont();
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
