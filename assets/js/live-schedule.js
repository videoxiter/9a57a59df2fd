/* Обновляет только график, сохраняя форму, открытый месяц и таймеры страницы. */
(function () {
  "use strict";
  let pending = null;
  let revision = null, owner = null;
  let last = 0;
  async function refresh(force) {
    const data = window.OTP_EMP || window.OTP_DATA;
    const auth = window.OTP_AUTH;
    if (!data || !auth || document.visibilityState === "hidden") return false;
    if (pending) return pending;
    if (!force && Date.now() - last < 15000) return false;
    last = Date.now();
    pending = (async () => {
      const slug = window.OTP_EMP ? window.OTP_BOOT.slug : "__data";
      const res = auth.scheduleDelta
        ? await auth.scheduleDelta(slug, !force && owner === data ? revision : null)
        : window.OTP_EMP ? await auth.profileGet(slug) : await auth.dataGet();
      if (!res?.ok || !res.payload?.schedule) return false;
      owner = data;
      revision = res.revision || null;
      if (JSON.stringify(data.schedule) === JSON.stringify(res.payload.schedule)) return false;
      // На этот объект ссылаются календари, стартовая и доска руководителя.
      const target = data.schedule || (data.schedule = {});
      Object.keys(target).forEach((key) => delete target[key]);
      Object.assign(target, res.payload.schedule);
      window.dispatchEvent(new Event("otp:schedule"));
      return true;
    })().catch(() => false).finally(() => { pending = null; });
    return pending;
  }
  window.OTP_LIVE_SCHEDULE = { refresh };
  setInterval(() => refresh(false), 30000);
  window.addEventListener("focus", () => refresh(false));
  document.addEventListener("visibilitychange", () => refresh(false));
})();
