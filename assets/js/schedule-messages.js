/* Личные сообщения о графике. Системный баннер не подтверждает прочтение. */
(function () {
  "use strict";
  const auth = window.OTP_AUTH, slug = window.OTP_BOOT?.slug;
  const session = slug && auth?.token(slug);
  if (!session || !auth.scheduleMessages) return;
  const titles = { published: "График опубликован", changed: "График изменён", poll: "Открыт опрос по графику" };
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "otp-message-title");
  dialog.style.cssText = "width:min(430px,88vw);box-sizing:border-box;padding:26px;border:1px solid #76968e;border-radius:20px;background:#102637;color:#fff;box-shadow:0 20px 70px #0007";
  const baseStyle = dialog.style.cssText;
  dialog.innerHTML = '<div style="font-size:13px;color:#8ce4ca;font-weight:700">ОТП · ГРАФИК РАБОТЫ</div>' +
    '<h2 id="otp-message-title" style="color:inherit;margin:14px 0 8px;font-size:23px"></h2>' +
    '<p style="line-height:1.55;margin:0"></p><div role="status" style="color:#ffb6a7;margin:12px 0"></div>' +
    '<button type="button" style="width:100%;border:0;border-radius:12px;padding:14px;background:#7de3bd;color:#062e26;cursor:pointer;font:inherit;font-weight:700">Ознакомлен(а)</button>';
  document.body.appendChild(dialog);
  dialog.addEventListener("cancel", e => e.preventDefault());
  const button = dialog.querySelector("button"), error = dialog.querySelector("[role=status]");
  let current, loading = false;
  const seen = new Set(), confirmed = new Set();
  function banner(item, body) {
    if (window.Notification?.permission !== "granted") return;
    const tag = "otp-message:" + slug + ":" + item.id;
    function send() {
      if (seen.has(tag) || confirmed.has(item.id) || auth.token(slug) !== session) return;
      try { if (localStorage.getItem(tag)) return; } catch {}
      const note = new Notification(titles[item.kind], { body, tag, requireInteraction: true });
      note.onclick = () => window.focus();
      note.onerror = () => {
        seen.delete(tag);
        try { localStorage.removeItem(tag); } catch {}
      };
      seen.add(tag);
      try { localStorage.setItem(tag, "1"); } catch {}
    }
    const delivery = navigator.locks ? navigator.locks.request(tag, send) : Promise.resolve().then(send);
    delivery.catch(() => seen.delete(tag));
  }
  const prefix = "otp-receipt:" + slug + ":";
  const retrying = new Set();
  const status = document.createElement("div");
  status.setAttribute("role", "status");
  status.style.cssText = "position:fixed;bottom:10px;right:10px;z-index:10001;background:#102637;color:white;max-width:min(400px,90vw);border-radius:10px;pointer-events:none";
  document.body.appendChild(status);
  let hide;
  function tell(text) {
    status.textContent = text;
    status.style.padding = "12px";
    clearTimeout(hide);
    hide = setTimeout(() => { status.textContent = ""; status.style.padding = ""; }, 6000);
  }
  function state(id) {
    try { return localStorage.getItem(prefix + id); } catch { return null; }
  }
  function save(id, value) {
    try {
      localStorage.setItem(prefix + id, value);
      return state(id) === value;
    } catch { return false; }
  }
  function forget(id) {
    try { localStorage.removeItem(prefix + id); } catch {}
  }
  function close() {
    current = null;
    dialog.close();
  }
  const jump = document.createElement("a");
  jump.textContent = "Открыть график";
  jump.style.cssText = "display:block;color:#9be5ff;margin:12px 0";
  const later = document.createElement("button");
  later.type = "button";
  later.textContent = "Напомнить через 30 минут";
  later.style.cssText = "width:100%;margin-top:8px;padding:12px;cursor:pointer;border:1px solid #76968e;border-radius:12px;color:white;background:transparent";
  button.before(jump);
  button.after(later);
  function postpone() {
    if (!current || current.kind === "poll" || button.disabled) return;
    if (!save(current.id, String(Date.now() + 1800000))) {
      error.textContent = "Не удалось отложить. Проверьте доступ к хранилищу браузера.";
      return;
    }
    close();
    check();
  }
  later.onclick = postpone;
  window.addEventListener("keydown", e => {
    if (e.key === "Escape" && current && current.kind !== "poll") postpone();
  });
  async function send(id) {
    if (retrying.has(id)) return;
    retrying.add(id);
    const attempt = async () => {
      if (auth.token(slug) !== session || state(id) !== "pending") return;
      const res = await auth.confirmMessage(slug, id, AbortSignal.timeout(8000));
      if (!res?.ok) throw new Error();
      confirmed.add(id);
      forget(id);
      tell("Ознакомление подтверждено.");
    };
    try {
      if (navigator.locks) await navigator.locks.request(prefix + id, attempt);
      else await attempt();
    } catch {
      tell("Подтверждение сохранено на устройстве. Повторим отправку автоматически.");
    } finally { retrying.delete(id); }
  }
  async function check() {
    if (loading || button.disabled) return;
    if (auth.token(slug) !== session) { close(); return; }
    loading = true;
    try {
      const feed = await auth.scheduleMessages(slug, AbortSignal.timeout(8000));
      if (!feed?.ok || !Array.isArray(feed.messages) || button.disabled || auth.token(slug) !== session) return;
      const latest = new Map();
      for (const m of feed.messages) {
        if (titles[m.kind] && m.kind !== "poll") latest.set(m.month, m.id);
      }
      const relevant = new Set(latest.values());
      try {
        for (const k of Object.keys(localStorage)) {
          if (k.startsWith(prefix) && !relevant.has(k.slice(prefix.length)) && !retrying.has(k.slice(prefix.length))) localStorage.removeItem(k);
        }
      } catch {}
      for (const id of relevant) if (state(id) === "pending") send(id);
      const item = feed.messages.find(m => {
        if (!titles[m.kind] || confirmed.has(m.id)) return false;
        if (m.kind === "poll") return !m.acked.includes("browser");
        if (latest.get(m.month) !== m.id || m.acked.length) return false;
        const value = state(m.id);
        if (value === "pending") return false;
        return !(Number(value) > Date.now());
      });
      if (!item) { close(); return; }
      const poll = item.kind === "poll";
      const [year, month] = item.month.split("-");
      const label = new Date(+year, +month - 1, 1).toLocaleString("ru-RU", { month: "long" }) + " " + year;
      const body = poll ? "Заполните пожелания на " + label + " в разделе «Опрос»." :
        "График на " + label + (item.kind === "changed" ? " изменён." : " опубликован.") + " Проверьте смены, время и роли.";
      if (current?.id !== item.id) { dialog.close(); error.textContent = ""; }
      current = item;
      dialog.querySelector("h2").textContent = titles[item.kind];
      dialog.querySelector("p").textContent = body;
      jump.hidden = later.hidden = poll;
      jump.style.display = poll ? "none" : "block";
      jump.href = "../graph/?month=" + encodeURIComponent(item.month);
      dialog.style.cssText = baseStyle + (poll ? "" : ";position:fixed;inset:auto 12px 12px auto;margin:0;z-index:10000;max-height:85vh;overflow:auto");
      if (!dialog.open) {
        if (poll) dialog.showModal();
        else {
          const prior = document.activeElement;
          dialog.show();
          prior?.focus({preventScroll:true});
        }
      }
      banner(item, body);
    } catch { if (current) error.textContent = "Нет связи. Повторим проверку автоматически."; }
    finally { loading = false; }
  }
  button.onclick = async () => {
    if (!current || button.disabled) return;
    if (auth.token(slug) !== session) { close(); tell("Вход изменился. Обновите страницу."); return; }
    const id = current.id;
    if (current.kind !== "poll" && save(id, "pending")) {
      close();
      tell("Подтверждение сохранено на устройстве. Отправляем…");
      send(id);
    } else {
      button.disabled = true;
      button.textContent = "Сохраняем…";
      try {
        const res = await auth.confirmMessage(slug, id, AbortSignal.timeout(8000));
        if (!res?.ok) throw new Error();
        confirmed.add(id);
        close();
      } catch { error.textContent = "Не удалось подтвердить. Проверьте связь и повторите."; }
      finally { button.disabled = false; button.textContent = "Ознакомлен(а)"; }
    }
    if (!current) check();
  };
  window.addEventListener("online", check);
  window.addEventListener("storage", e => {
    if (!e.key?.startsWith(prefix)) return;
    if (current && state(current.id)) close();
    check();
  });
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", check);
  setInterval(check, 30000);
  check();
})();
