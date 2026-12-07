// «Regala LeggiAmo»: the form, the live preview and the two downloads. Everything stays in the browser.
(function () {
  "use strict";
  const gift = window.LeggiAmoGift;
  const base = "../";
  const $ = (id) => document.getElementById(id);
  const preview = $("preview"), note = $("preview-note");
  let view = "digital";

  function cleanCode(value) { return value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 32); }
  const platform = () => document.querySelector('input[name="platform"]:checked').value;

  function data() {
    return {
      platform: platform(),
      companion: document.querySelector('input[name="companion"]:checked').value,
      child: $("child").value.trim(),
      giver: $("giver").value.trim(),
      message: $("message").value.replace(/\s+/g, " ").trim(),
      code: cleanCode($("code").value),
    };
  }

  function codeProblem(code) {
    if (!code) return "";
    if (platform() === "ios") {
      if (code.length < 16) return "Di solito i codici App Store hanno 16 caratteri: controllate di averlo copiato tutto. Il biglietto si crea comunque.";
      if (code.length > 16) return "Di solito i codici App Store hanno 16 caratteri: controllate di averlo copiato bene. Il biglietto si crea comunque.";
    } else if (code.length < 16) return "Di solito i codici Google Play hanno 16 caratteri, ma quelli arrivati per email possono essere diversi: controllate di averlo copiato tutto. Il biglietto si crea comunque.";
    return "";
  }
  function codeHint() {
    return platform() === "ios"
      ? "Il codice di 16 caratteri, sul retro della carta o nell’email. Se lo lasciate vuoto, sul biglietto resta uno spazio per scriverlo a mano."
      : "Il codice sul retro della carta o nell’email. Se lo lasciate vuoto, sul biglietto resta uno spazio per scriverlo a mano.";
  }
  function showPlatform() {
    const ios = platform() === "ios";
    document.querySelectorAll("[data-ios]").forEach((el) => { el.hidden = !ios; });
    document.querySelectorAll("[data-android]").forEach((el) => { el.hidden = ios; });
  }

  let pending = null;
  function refresh() {
    clearTimeout(pending);
    pending = setTimeout(async () => {
      const d = data();
      const problem = codeProblem(d.code), hint = $("code-hint");
      hint.textContent = problem || (d.code ? "Codice pronto ✓" : codeHint());
      hint.classList.toggle("warn", Boolean(problem));
      preview.width = view === "digital" ? 840 : 1190;
      if (view === "digital") await gift.drawDigital(preview, d, base); else await gift.drawPrint(preview, d, base);
      note.textContent = view === "digital" ? "Così lo riceverà sul telefono." : "Il foglio A4: la metà in alto è capovolta apposta, con le pieghe torna dritta.";
    }, 120);
  }

  function fileName(ext) {
    const who = data().child.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return `regalo-leggiamo${who ? "-" + who : ""}.${ext}`;
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // Counts a finished card, and nothing else: a tiny empty page is loaded out of sight, and the site's
  // visit counter sees it as one visit. Name, message and code never leave this page. Once per kind per visit.
  const counted = {};
  function countCard(kind) {
    const key = data().code ? kind : "senza-codice";
    if (counted[key]) return;
    counted[key] = true;
    const frame = document.createElement("iframe");
    frame.src = `creato/${key}/`;
    frame.hidden = true;
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    document.body.appendChild(frame);
  }

  $("share").addEventListener("click", async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1080;
    await gift.drawDigital(canvas, data(), base);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const file = new File([blob], fileName("png"), { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "Un regalo per te!" }); countCard("telefono"); return; } catch (e) { if (e.name === "AbortError") return; }
    }
    download(blob, file.name);
    countCard("telefono");
  });

  $("print").addEventListener("click", async () => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(gift.A4.w / 72 * 250); // 250 dpi
    await gift.drawPrint(canvas, data(), base);
    download(gift.pdfFromCanvas(canvas, gift.A4.w, gift.A4.h), fileName("pdf"));
    countCard("stampa");
  });

  document.querySelectorAll(".tabs button").forEach((button) => button.addEventListener("click", () => {
    view = button.dataset.view;
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b === button)));
    refresh();
  }));

  $("code").addEventListener("input", (event) => {
    const input = event.target, clean = cleanCode(input.value);
    input.value = gift.formatCode(clean);
    refresh();
  });
  ["child", "giver"].forEach((id) => $(id).addEventListener("input", refresh));
  $("message").addEventListener("input", () => {
    const n = $("message").value.length;
    $("message-count").textContent = n ? `${n} su 140 caratteri. Il testo si adatta da solo allo spazio del biglietto.` : "Se lo lasciate vuoto: «Buon Natale!». Massimo 140 caratteri.";
    refresh();
  });
  document.querySelectorAll('input[name="companion"]').forEach((r) => r.addEventListener("change", refresh));
  document.querySelectorAll('input[name="platform"]').forEach((r) => r.addEventListener("change", () => { showPlatform(); refresh(); }));
  document.querySelectorAll(".info-button").forEach((button) => button.addEventListener("click", () => {
    const box = document.getElementById(button.getAttribute("aria-controls"));
    const open = button.getAttribute("aria-expanded") !== "true";
    button.setAttribute("aria-expanded", String(open));
    box.hidden = !open;
  }));
  showPlatform();
  refresh();
})();
