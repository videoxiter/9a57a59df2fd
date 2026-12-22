/* Обновляет только график, сохраняя форму, открытый месяц и таймеры страницы. */
(function () {
  "use strict";
  let pending = null;
  let revision = null, owner = null;
  let last = 0;
  async function refresh(force, strict = false) {
    const data = window.OTP_EMP || window.OTP_DATA;
    const auth = window.OTP_AUTH;
    if (!data || !auth || (!strict && document.visibilityState === "hidden")) return false;
    if (pending) {
      if (!strict) return pending;
      await pending;
    }
    if (!force && Date.now() - last < 15000) return false;
    last = Date.now();
    pending = (async () => {
      const slug = window.OTP_EMP ? window.OTP_BOOT.slug : "__data";
      const start = strict && window.OTP_SECTION === "start" && auth.startProfile;
      const res = start ? await auth.startProfile(slug) : auth.scheduleDelta
        ? await auth.scheduleDelta(slug, !force && owner === data ? revision : null, window.OTP_SECTION === "start" ? AbortSignal.timeout(6000) : undefined)
        : window.OTP_EMP ? await auth.profileGet(slug) : await auth.dataGet();
      if (!res?.ok || !res.payload?.schedule || (start && !res.payload.schedule.months)) return false;
      owner = data;
      revision = res.revision || null;
      if (window.OTP_SECTION === "start" && !start && res.payload.schedule.months) {
        const today = window.OTP_SHIFT_REMINDERS.moscowDay(Date.now());
        const weekAgo = window.OTP_SHIFT_REMINDERS.moscowDay(Date.now() - 7 * 86400000);
        for (const month of Object.keys(res.payload.schedule.months)) {
          if (month !== today.slice(0, 7) && month !== weekAgo.slice(0, 7)) delete res.payload.schedule.months[month];
        }
      }
      if (JSON.stringify(data.schedule) === JSON.stringify(res.payload.schedule)) return strict;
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
