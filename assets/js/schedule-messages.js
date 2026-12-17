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
  async function check() {
    if (loading || button.disabled) return;
    if (auth.token(slug) !== session) { dialog.close(); return; }
    loading = true;
    try {
      const feed = await auth.scheduleMessages(slug);
      if (!feed?.ok || !Array.isArray(feed.messages) || button.disabled || auth.token(slug) !== session) return;
      const item = feed.messages.find(m => titles[m.kind] && !m.acked.includes("browser") && !confirmed.has(m.id));
      if (!item) { current = null; dialog.close(); return; }
      const [year, month] = item.month.split("-");
      const label = new Date(+year, +month - 1, 1).toLocaleString("ru-RU", { month: "long" }) + " " + year;
      const body = item.kind === "poll" ? "Заполните пожелания на " + label + " в разделе «Опрос»." :
        "График на " + label + (item.kind === "changed" ? " изменён." : " опубликован.") + " Проверьте свои смены и линии.";
      if (current?.id !== item.id) error.textContent = "";
      current = item;
      dialog.querySelector("h2").textContent = titles[item.kind];
      dialog.querySelector("p").textContent = body;
      if (!dialog.open) dialog.showModal();
      banner(item, body);
    } catch { if (current) error.textContent = "Нет связи. Повторите подтверждение позже."; }
    finally { loading = false; }
  }
  button.onclick = async () => {
    if (!current || button.disabled || auth.token(slug) !== session) return;
    button.disabled = true;
    try {
      const res = await auth.confirmMessage(slug, current.id);
      if (!res?.ok) throw new Error();
      confirmed.add(current.id);
      current = null;
      dialog.close();
    } catch { error.textContent = "Не удалось подтвердить. Проверьте связь и повторите."; }
    finally { button.disabled = false; }
    if (!current) check();
  };
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", check);
  setInterval(check, 30000);
  check();
})();
