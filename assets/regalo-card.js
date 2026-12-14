// «Regala LeggiAmo»: the gift card drawn in the browser, nothing is sent anywhere.
// A small QR encoder (byte mode, level M, versions 1–6), the card on a <canvas>
// (one tall image for the phone, one A4 sheet to fold into an A6 card) and a tiny PDF writer.
(function () {
  "use strict";

  // MARK: QR code

  const EC_M = { // version: [ec codewords per block, blocks, data codewords per block]
    1: [10, 1, 16], 2: [16, 1, 28], 3: [26, 1, 44], 4: [18, 2, 32], 5: [24, 2, 43], 6: [16, 4, 27],
  };
  const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34] };

  function gfMul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xff;
  }

  function rsDivisor(degree) {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < result.length; j++) {
        result[j] = gfMul(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return result;
  }

  function rsRemainder(data, divisor) {
    const result = divisor.map(() => 0);
    for (const b of data) {
      const factor = b ^ result.shift();
      result.push(0);
      divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor); });
    }
    return result;
  }

  function qrEncode(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    let version = 1;
    while (version <= 6) {
      const [, blocks, dataPerBlock] = EC_M[version];
      if (4 + 8 + bytes.length * 8 <= blocks * dataPerBlock * 8) break;
      version++;
    }
    if (version > 6) throw new Error("Testo troppo lungo per il QR");
    const [ecLen, blocks, dataPerBlock] = EC_M[version];
    const capacity = blocks * dataPerBlock * 8;

    // Data bits: byte mode, length, bytes, terminator, padding.
    const bits = [];
    const push = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
    push(4, 4); push(bytes.length, 8); bytes.forEach((b) => push(b, 8));
    push(0, Math.min(4, capacity - bits.length));
    push(0, (8 - (bits.length % 8)) % 8);
    for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));

    // Blocks with their error correction, interleaved.
    const divisor = rsDivisor(ecLen);
    const dataBlocks = [], ecBlocks = [];
    for (let b = 0; b < blocks; b++) {
      const block = data.slice(b * dataPerBlock, (b + 1) * dataPerBlock);
      dataBlocks.push(block); ecBlocks.push(rsRemainder(block, divisor));
    }
    const codewords = [];
    for (let i = 0; i < dataPerBlock; i++) dataBlocks.forEach((block) => codewords.push(block[i]));
    for (let i = 0; i < ecLen; i++) ecBlocks.forEach((block) => codewords.push(block[i]));

    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, dark) => { modules[y][x] = dark; isFunction[y][x] = true; };

    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    const finder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy, dist = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, dist !== 2 && dist !== 4);
      }
    };
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    const align = ALIGN[version], last = align.length - 1;
    align.forEach((ax, i) => align.forEach((ay, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }));

    const formatBits = (mask) => {
      const value = (0 << 3) | mask; // level M = 00
      let rem = value;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      const f = ((value << 10) | rem) ^ 0x5412;
      const bit = (i) => ((f >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) set(8, i, bit(i));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
      set(8, size - 8, true);
    };
    formatBits(0);

    // The codewords, in the zigzag.
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j, upward = ((right + 1) & 2) === 0, y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && i < codewords.length * 8) {
          modules[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
          i++;
        }
      }
    }

    const maskTest = [
      (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
      (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
    ];
    const applyMask = (mask) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (!isFunction[y][x] && maskTest[mask](x, y)) modules[y][x] = !modules[y][x];
      }
    };
    const penalty = () => {
      let score = 0, dark = 0;
      for (let a = 0; a < size; a++) {
        let runRow = 1, runCol = 1;
        for (let b = 1; b < size; b++) {
          if (modules[a][b] === modules[a][b - 1]) { runRow++; if (runRow === 5) score += 3; else if (runRow > 5) score++; } else runRow = 1;
          if (modules[b][a] === modules[b - 1][a]) { runCol++; if (runCol === 5) score += 3; else if (runCol > 5) score++; } else runCol = 1;
        }
      }
      for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
        const c = modules[y][x];
        if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3;
      }
      modules.forEach((row) => row.forEach((m) => { if (m) dark++; }));
      const total = size * size;
      score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
      return score;
    };
    let best = 0, bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      applyMask(mask); formatBits(mask);
      const score = penalty();
      if (score < bestScore) { best = mask; bestScore = score; }
      applyMask(mask);
    }
    applyMask(best); formatBits(best);
    return modules;
  }

  // MARK: Themes and images

  const THEMES = {
    unicorn: {
      sky: ["#E8DEFC", "#FFE6EE", "#FCF8F0"], ink: "#342654", accent: "#7A4DC9", soft: "#6E6382",
      warm: "#D8405A", sparkle: "rgba(122,77,201,0.28)", box: "rgba(255,255,255,0.78)",
    },
    explorer: {
      sky: ["#142154", "#213885", "#305CB8"], ink: "#FFFFFF", accent: "#F4B740", soft: "rgba(255,255,255,0.78)",
      warm: "#FFD36E", sparkle: "rgba(255,255,255,0.35)", box: "rgba(255,255,255,0.94)",
    },
  };
  const BOX_INK = "#342654", BOX_ACCENT = "#7A4DC9", BOX_SOFT = "#6E6382", GOLD = "#F4B740";
  const FONT = 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", system-ui, sans-serif';

  const imageCache = {};
  function loadImage(src) {
    if (!imageCache[src]) {
      imageCache[src] = new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
      });
    }
    return imageCache[src];
  }
  async function assets(base, companion) {
    const name = companion === "explorer" ? "explorer" : "unicorn";
    const [cover, inside, icon] = await Promise.all([
      loadImage(`${base}assets/${name}-1.webp`), loadImage(`${base}assets/${name}-3.webp`), loadImage(`${base}assets/app-icon.png`),
    ]);
    return { cover, inside, icon };
  }

  // MARK: Drawing helpers

  function font(size, weight) { return `${weight || 700} ${size}px ${FONT}`; }

  function text(ctx, value, x, y, size, color, weight, align) {
    ctx.font = font(size, weight); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "alphabetic";
    ctx.fillText(value, x, y);
  }

  /// One line that shrinks until it fits `maxWidth`.
  function fitText(ctx, value, x, y, size, color, weight, maxWidth) {
    let s = size;
    ctx.font = font(s, weight);
    while (s > 8 && ctx.measureText(value).width > maxWidth) { s -= 1; ctx.font = font(s, weight); }
    text(ctx, value, x, y, s, color, weight);
  }

  function wrap(ctx, value, size, weight, maxWidth) {
    ctx.font = font(size, weight);
    const lines = [];
    let line = "";
    value.split(" ").forEach((word) => {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = word; } else line = test;
    });
    if (line) lines.push(line);
    return lines;
  }

  /// A free message in at most `maxLines` lines: the size goes down until it fits,
  /// and only at the smallest size the last line is cut with «…». The card's layout never moves.
  function fitLines(ctx, value, maxWidth, size, minSize, weight, maxLines) {
    const clean = value.replace(/\s+/g, " ").trim();
    for (let s = size; s >= minSize; s -= 0.5) {
      const lines = wrap(ctx, clean, s, weight, maxWidth);
      if (lines.length <= maxLines) return { lines, size: s };
    }
    const lines = wrap(ctx, clean, minSize, weight, maxWidth).slice(0, maxLines);
    ctx.font = font(minSize, weight);
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(last + "…").width > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = last.replace(/\s+$/, "") + "…";
    return { lines, size: minSize };
  }

  function paragraph(ctx, value, x, y, size, color, weight, maxWidth, lineHeight, align) {
    const lines = wrap(ctx, value, size, weight, maxWidth);
    lines.forEach((l, i) => text(ctx, l, x, y + i * lineHeight, size, color, weight, align));
    return y + (lines.length - 1) * lineHeight;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function sky(ctx, theme, x, y, w, h) {
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    theme.sky.forEach((c, i) => g.addColorStop(i / (theme.sky.length - 1), c));
    return g;
  }

  function sparkles(ctx, theme, points, w, h) {
    points.forEach(([px, py, s, gold]) => text(ctx, "✦", px * w, py * h, s, gold ? GOLD : theme.sparkle, 400));
  }

  function bow(ctx, x, y, w, h) {
    const red = "#DB405C", dark = "#B82945";
    ctx.save(); ctx.translate(x, y);
    ctx.fillStyle = red; ctx.globalAlpha = 0.9;
    ctx.beginPath(); ctx.moveTo(0.47 * w, 0.4 * h); ctx.lineTo(0.22 * w, 0.98 * h); ctx.lineTo(0.36 * w, 0.9 * h); ctx.lineTo(0.42 * w, h); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(0.53 * w, 0.4 * h); ctx.lineTo(0.78 * w, 0.98 * h); ctx.lineTo(0.64 * w, 0.9 * h); ctx.lineTo(0.58 * w, h); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
    const ell = (cx, cy, rx, ry, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); };
    ell(0.25 * w, 0.33 * h, 0.23 * w, 0.25 * h, red); ell(0.75 * w, 0.33 * h, 0.23 * w, 0.25 * h, red);
    ell(0.27 * w, 0.33 * h, 0.12 * w, 0.13 * h, "rgba(255,255,255,0.25)"); ell(0.73 * w, 0.33 * h, 0.12 * w, 0.13 * h, "rgba(255,255,255,0.25)");
    ell(0.5 * w, 0.35 * h, 0.12 * w, 0.15 * h, dark);
    ctx.restore();
  }

  function image(ctx, img, cx, top, height) {
    const w = height * img.width / img.height;
    ctx.drawImage(img, cx - w / 2, top, w, height);
  }

  function qr(ctx, value, cx, top, size) {
    const modules = qrEncode(value);
    const pad = size * 0.06, frame = size + pad * 2;
    ctx.fillStyle = "#FFFFFF"; roundRect(ctx, cx - frame / 2, top, frame, frame, size * 0.1); ctx.fill();
    ctx.strokeStyle = GOLD; ctx.lineWidth = size * 0.025;
    roundRect(ctx, cx - frame / 2 + ctx.lineWidth / 2, top + ctx.lineWidth / 2, frame - ctx.lineWidth, frame - ctx.lineWidth, size * 0.1); ctx.stroke();
    // A quiet zone of two modules inside the white frame.
    const cells = modules.length + 4, cell = size / cells, x0 = cx - size / 2 + cell * 2, y0 = top + pad + cell * 2;
    ctx.fillStyle = "#000000";
    modules.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) ctx.fillRect(x0 + x * cell, y0 + y * cell, cell + 0.35, cell + 0.35);
    }));
    return top + frame;
  }

  function formatCode(code) { return code ? code.match(/.{1,4}/g).join(" ") : ""; }

  // What changes between iPhone and Android: the store, where to redeem, the short download address.
  const PLATFORMS = {
    ios: {
      card: "Codice della carta regalo App Store", download: "leggiamo.app/ios", device: "Su iPhone o iPad vai su",
      redeem: "App Store › la tua foto in alto › «Riscatta carta regalo o codice» › scrivi il codice", prefix: "i",
      account: "Usa lo stesso account Apple con cui scarichi LeggiAmo.",
      unlock: "Alla fine della guida tocca «Sblocca ora», oppure «Prova» nel menu: paga il credito della carta.",
    },
    android: {
      card: "Codice della carta regalo Google Play", download: "leggiamo.app/android", device: "Sul telefono Android vai su",
      redeem: "Play Store › la tua foto in alto › «Pagamenti e abbonamenti» › «Utilizza codice» › scrivi il codice", prefix: "a",
      account: "Usa lo stesso account Google con cui scarichi LeggiAmo.",
      unlock: "Alla fine della guida tocca «Sblocca ora», oppure «Prova» nel menu. Controlla che paghi il saldo di Google Play.",
    },
  };
  const platformOf = (data) => PLATFORMS[data.platform] || PLATFORMS.ios;

  function giftLink(data) {
    const p = platformOf(data);
    return data.code ? `https://leggiamo.app/regalo#${p.prefix}-${data.code}` : `https://leggiamo.app/regalo#${p.prefix}`;
  }

  function numberDot(ctx, n, x, y, r) {
    ctx.fillStyle = BOX_ACCENT; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    text(ctx, String(n), x, y + r * 0.42, r * 1.15, "#FFFFFF", 800);
  }

  /// The QR, the code and the three steps, on a white box. Returns the bottom.
  function opening(ctx, data, cx, top, q) {
    let y = qr(ctx, giftLink(data), cx, top, q);
    y += q * 0.12;
    fitText(ctx, platformOf(data).card, cx, y, q * 0.075, BOX_SOFT, 600, q * 1.5);
    y += q * 0.15;
    if (data.code) {
      // Longer codes than usual shrink to stay inside the box.
      let codeSize = q * 0.11;
      const mono = (size) => `700 ${size}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.font = mono(codeSize);
      while (codeSize > q * 0.05 && ctx.measureText(formatCode(data.code)).width > q * 1.65) { codeSize -= 0.5; ctx.font = mono(codeSize); }
      ctx.fillStyle = BOX_INK; ctx.textAlign = "center";
      ctx.fillText(formatCode(data.code), cx, y);
    } else {
      ctx.strokeStyle = BOX_SOFT; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      roundRect(ctx, cx - q * 0.65, y - q * 0.12, q * 1.3, q * 0.18, 6); ctx.stroke(); ctx.setLineDash([]);
    }
    y += q * 0.2;
    const steps = ["Inquadra il codice QR", "Tocca «Riscatta il regalo»", "Scarica LeggiAmo e sbloccalo"];
    ctx.font = font(q * 0.085, 600);
    const widest = Math.max(...steps.map((s) => ctx.measureText(s).width)) + q * 0.2;
    const left = cx - widest / 2;
    steps.forEach((s, i) => {
      y += q * 0.15;
      numberDot(ctx, i + 1, left + q * 0.065, y - q * 0.03, q * 0.065);
      text(ctx, s, left + q * 0.17, y, q * 0.085, BOX_INK, 600, "left");
    });
    y += q * 0.2;
    text(ctx, "Il QR non funziona? Scrivi nel browser:", cx, y, q * 0.07, BOX_SOFT, 600);
    y += q * 0.13;
    text(ctx, "leggiamo.app/regalo", cx, y, q * 0.115, BOX_ACCENT, 800);
    y += q * 0.1;
    text(ctx, "e inserisci il codice della carta", cx, y, q * 0.07, BOX_SOFT, 600);
    return y;
  }

  /// Without the QR, step by step. Returns the bottom.
  function manual(ctx, data, x, top, width, s) {
    const p = platformOf(data);
    let y = top + s * 1.2;
    text(ctx, "Senza QR, passo per passo", x, y, s * 1.1, BOX_INK, 800, "left");
    const step = (n, title, lines) => {
      y += s * 1.9;
      numberDot(ctx, n, x + s * 0.75, y - s * 0.35, s * 0.75);
      text(ctx, title, x + s * 2.1, y, s * 1.05, BOX_INK, 800, "left");
      lines(x + s * 2.1);
    };
    step(1, "Scarica LeggiAmo", (lx) => {
      y += s * 1.45;
      text(ctx, p.device, lx, y, s, BOX_SOFT, 600, "left");
      y += s * 1.4;
      text(ctx, p.download, lx, y, s * 1.15, BOX_ACCENT, 800, "left");
    });
    step(2, "Riscatta la carta regalo", (lx) => {
      y += s * 1.45;
      y = paragraph(ctx, p.redeem, lx, y, s, BOX_INK, 500, width - (lx - x), s * 1.35, "left");
      // The credit belongs to the account that redeems it: say so, or the unlock asks for a card.
      y += s * 1.4;
      y = paragraph(ctx, p.account, lx, y, s, BOX_ACCENT, 700, width - (lx - x), s * 1.35, "left");
    });
    step(3, "Apri LeggiAmo e sbloccalo", (lx) => {
      y += s * 1.45;
      y = paragraph(ctx, p.unlock, lx, y, s, BOX_INK, 500, width - (lx - x), s * 1.35, "left");
    });
    return y + s * 0.8;
  }

  /// «Cos'è LeggiAmo?»: always on the card, whatever the message says.
  function about(ctx, data, x, y, w, h, s) {
    ctx.fillStyle = "rgba(255,255,255,0.86)"; roundRect(ctx, x, y, w, h, s * 1.4); ctx.fill();
    const cx = x + w / 2;
    text(ctx, "Cos’è LeggiAmo?", cx, y + s * 1.9, s * 1.12, BOX_ACCENT, 800);
    const name = data.companion === "explorer" ? "il piccolo esploratore" : "l’unicorno magico";
    const body = `Un gioco per imparare a leggere in italiano, una sillaba alla volta, insieme a mamma o papà. Si parte dalle lettere che il bambino conosce già, con ${name} che cresce a ogni parola letta.`;
    const fitted = fitLines(ctx, body, w - s * 2.4, s, s * 0.82, 500, 5);
    const lh = fitted.size * 1.35;
    const top = y + s * 1.9 + (h - s * 1.9 - fitted.lines.length * lh) / 2 + fitted.size * 0.9;
    fitted.lines.forEach((line, i) => text(ctx, line, cx, top + i * lh, fitted.size, BOX_INK, 500));
  }

  function wordmark(ctx, icon, cx, baseline, size, color) {
    ctx.font = font(size, 800);
    const iconSize = size * 1.5, gap = size * 0.3, w = iconSize + gap + ctx.measureText("LeggiAmo").width;
    const left = cx - w / 2;
    ctx.save(); roundRect(ctx, left, baseline - size * 1.2, iconSize, iconSize, size * 0.34); ctx.clip();
    ctx.drawImage(icon, left, baseline - size * 1.2, iconSize, iconSize); ctx.restore();
    text(ctx, "LeggiAmo", left + iconSize + gap, baseline, size, color, 800, "left");
  }

  // MARK: Digital: one tall image (420 × 1120 units)

  const DIGITAL = { w: 420, h: 1350 };

  async function drawDigital(canvas, data, base) {
    const img = await assets(base, data.companion), theme = THEMES[data.companion];
    const scale = canvas.width / DIGITAL.w;
    canvas.height = Math.round(DIGITAL.h * scale);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const W = DIGITAL.w, cx = W / 2;
    ctx.fillStyle = sky(ctx, theme, 0, 0, W, DIGITAL.h); ctx.fillRect(0, 0, W, DIGITAL.h);
    sparkles(ctx, theme, [[0.1, 0.05, 22, 1], [0.88, 0.09, 16, 0], [0.07, 0.36, 14, 0], [0.93, 0.31, 20, 1], [0.06, 0.6, 18, 1], [0.94, 0.66, 14, 0]], W, DIGITAL.h);
    bow(ctx, cx - 35, 30, 70, 50);
    text(ctx, "Un regalo per te,", cx, 122, 30, theme.ink, 800);
    fitText(ctx, `${data.child || "…"}!`, cx, 172, 46, theme.accent, 800, W - 40);
    image(ctx, img.cover, cx, 186, 200);
    // The message and who sends it: a fixed area (four lines at most), so nothing below ever moves.
    const message = fitLines(ctx, data.message || "Buon Natale!", W - 80, 17, 12, 700, 4);
    const lineHeight = message.size * 1.3, block = message.lines.length * lineHeight + (data.giver ? 25 : 0);
    const my = 398 + (114 - block) / 2 + message.size * 0.95;
    message.lines.forEach((line, i) => text(ctx, line, cx, my + i * lineHeight, message.size, theme.warm, 700));
    if (data.giver) fitText(ctx, `da ${data.giver} ♥`, cx, my + (message.lines.length - 1) * lineHeight + 25, 17, theme.warm, 800, W - 40);
    about(ctx, data, 30, 522, W - 60, 98, 11.5);
    // The opening box.
    const shift = 150;
    ctx.fillStyle = theme.box; roundRect(ctx, 60, 482 + shift, W - 120, 412, 26); ctx.fill();
    opening(ctx, data, cx, 502 + shift, 150);
    ctx.fillStyle = theme.box; roundRect(ctx, 30, 904 + shift, W - 60, 246, 22); ctx.fill();
    manual(ctx, data, 48, 908 + shift, W - 96, 11.5);
    wordmark(ctx, img.icon, cx, 1182 + shift, 15, theme.ink);
  }

  // MARK: Print: A4, folded twice into an A6 card (units: PDF points)

  const A4 = { w: 595.28, h: 841.89 };
  const PANEL = { w: A4.w / 2, h: A4.h / 2 };

  function panelFrame(ctx, theme) {
    ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, PANEL.w, PANEL.h);
    ctx.fillStyle = sky(ctx, theme, 14, 14, PANEL.w - 28, PANEL.h - 28);
    roundRect(ctx, 14, 14, PANEL.w - 28, PANEL.h - 28, 16); ctx.fill();
  }

  function cover(ctx, data, img, theme) {
    panelFrame(ctx, theme);
    const cx = PANEL.w / 2;
    sparkles(ctx, theme, [[0.14, 0.1, 16, 1], [0.85, 0.13, 12, 0], [0.12, 0.6, 11, 0], [0.88, 0.55, 15, 1]], PANEL.w, PANEL.h);
    bow(ctx, cx - 28, 40, 56, 40);
    text(ctx, "Un regalo", cx, 112, 26, theme.ink, 800);
    text(ctx, "per te,", cx, 140, 26, theme.ink, 800);
    fitText(ctx, `${data.child || "…"}!`, cx, 180, 36, theme.accent, 800, PANEL.w - 60);
    image(ctx, img.cover, cx, 196, 170);
    wordmark(ctx, img.icon, cx, PANEL.h - 36, 13, theme.ink);
  }

  function insideLeft(ctx, data, img, theme) {
    panelFrame(ctx, theme);
    const cx = PANEL.w / 2;
    text(ctx, "Buon Natale,", cx, 72, 22, theme.ink, 800);
    fitText(ctx, `${data.child || "…"}!`, cx, 102, 28, theme.accent, 800, PANEL.w - 60);
    // The message: a fixed area of three lines, centred, so it never pushes what is below.
    const message = fitLines(ctx, data.message || "Un regalo per leggere insieme!", PANEL.w - 64, 13, 9.5, 700, 3);
    const lineHeight = message.size * 1.32;
    const top = 116 + (54 - message.lines.length * lineHeight) / 2 + message.size * 0.95;
    message.lines.forEach((line, i) => text(ctx, line, cx, top + i * lineHeight, message.size, theme.warm, 700));
    about(ctx, data, 26, 178, PANEL.w - 52, 98, 9.4);
    image(ctx, img.inside, cx, 282, 64);
    text(ctx, "Con tanto affetto,", cx, 364, 12, theme.soft, 600);
    fitText(ctx, data.giver || "…", cx, 386, 19, theme.warm, 800, PANEL.w - 60);
  }

  function insideRight(ctx, data, img, theme) {
    panelFrame(ctx, theme);
    const cx = PANEL.w / 2;
    ctx.fillStyle = theme.box; roundRect(ctx, 30, 30, PANEL.w - 60, PANEL.h - 60, 18); ctx.fill();
    text(ctx, "Apri il regalo", cx, 66, 20, BOX_INK, 800);
    opening(ctx, data, cx, 80, 108);
    text(ctx, "Serve l'aiuto di mamma o papà ♥", cx, PANEL.h - 40, 11, BOX_SOFT, 600);
  }

  function back(ctx, data, img, theme) {
    panelFrame(ctx, theme);
    const cx = PANEL.w / 2;
    wordmark(ctx, img.icon, cx, 64, 15, theme.ink);
    text(ctx, "Imparare a leggere insieme,", cx, 92, 11.5, theme.soft, 500);
    text(ctx, "una sillaba alla volta", cx, 107, 11.5, theme.soft, 500);
    ctx.fillStyle = theme.box; roundRect(ctx, 30, 124, PANEL.w - 60, 226, 14); ctx.fill();
    manual(ctx, data, 42, 126, PANEL.w - 84, 9.4);
    text(ctx, "leggiamo.app", cx, PANEL.h - 36, 11, theme.accent, 800);
  }

  async function drawPrint(canvas, data, base) {
    const img = await assets(base, data.companion), theme = THEMES[data.companion];
    const scale = canvas.width / A4.w;
    canvas.height = Math.round(A4.h * scale);
    const ctx = canvas.getContext("2d");
    const place = (fn, x, y, upsideDown) => {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      if (upsideDown) { ctx.translate(x + PANEL.w, y + PANEL.h); ctx.rotate(Math.PI); } else ctx.translate(x, y);
      fn(ctx, data, img, theme);
    };
    // After the folds: bottom right is the cover, bottom left the back,
    // the top half (upside down) the inside, left page over the cover's back.
    place(insideRight, 0, 0, true);
    place(insideLeft, PANEL.w, 0, true);
    place(back, 0, PANEL.h, false);
    place(cover, PANEL.w, PANEL.h, false);
    // Fold marks, only in the white edge.
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.strokeStyle = "rgba(128,128,128,0.6)"; ctx.lineWidth = 0.6; ctx.setLineDash([2, 2]);
    [[0, A4.h / 2, 11, A4.h / 2], [A4.w - 11, A4.h / 2, A4.w, A4.h / 2], [A4.w / 2, 0, A4.w / 2, 11], [A4.w / 2, A4.h - 11, A4.w / 2, A4.h]]
      .forEach(([x1, y1, x2, y2]) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); });
    ctx.setLineDash([]);
  }

  // MARK: PDF with one JPEG page

  function pdfFromCanvas(canvas, pageWidth, pageHeight) {
    const jpeg = atob(canvas.toDataURL("image/jpeg", 0.92).split(",")[1]);
    const jpegBytes = Uint8Array.from(jpeg, (c) => c.charCodeAt(0));
    const enc = new TextEncoder();
    const parts = [], offsets = [];
    let length = 0;
    const add = (chunk) => { const bytes = typeof chunk === "string" ? enc.encode(chunk) : chunk; parts.push(bytes); length += bytes.length; };
    const object = (n, body) => { offsets[n] = length; add(`${n} 0 obj\n${body}\nendobj\n`); };
    add("%PDF-1.4\n");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    object(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
    object(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
    offsets[4] = length;
    add(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
    add(jpegBytes);
    add("\nendstream\nendobj\n");
    const content = `q ${pageWidth} 0 0 ${pageHeight} 0 0 cm /Im0 Do Q`;
    object(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    const xref = length;
    let table = "xref\n0 6\n0000000000 65535 f \n";
    for (let n = 1; n <= 5; n++) table += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
    add(`${table}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: "application/pdf" });
  }

  window.LeggiAmoGift = { drawDigital, drawPrint, pdfFromCanvas, qrEncode, A4, formatCode };
})();
