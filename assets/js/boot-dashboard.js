/* Страницы дашборда: общий dataset (data.js) не лежит в открытом доступе.
   Вход администратора → загрузка payload из базы → затем модули дашборда. */
(function () {
  "use strict";
  var B = window.OTP_BOOT || {};
  var A = window.OTP_AUTH;
  var PREFIX = B.prefix || "";
  var V = B.v || "";

  function loadScripts(names, done) {
    if (!names.length) { if (done) done(); return; }
    var name = names.shift();
    var s = document.createElement("script");
    s.src = PREFIX + "assets/js/" + name + "?v=" + (["shift-details.js", "hr.js", "shift-requests.js"].includes(name) ? "20261221-roles" : name === "main.js" ? "20261225-annual" : name === "status-delegate.js" ? "20261223-411" : name === "monthly-results.js" ? "20261225-adaptation-sla" : name === "publication.js" ? "20261210-msk" : ["live-schedule.js", "publication.js"].includes(name) ? "20261130-publication" : V);
    s.onload = function () { loadScripts(names, done); };
    s.onerror = function () { showError("Не удалось загрузить модуль " + name); };
    document.body.appendChild(s);
  }

  function showError(text) {
    // прячем содержимое через css-класс, а не visibility: иначе спрячется и само окно
    document.documentElement.classList.add("auth-lock");
    if (document.querySelector(".auth-gate")) return;
    var box = document.createElement("div");
    box.className = "auth-gate";
    box.innerHTML = '<div class="auth-box"><h3>Данные недоступны</h3><p>' + text + '</p>'
      + '<button class="btn btn-primary" type="button">Повторить</button></div>';
    box.querySelector("button").addEventListener("click", function () { location.reload(); });
    document.body.appendChild(box);
  }

  function boot() {
    if (!A || !A.protect) { showError("Не загрузился модуль авторизации."); return; }
    // нет сессии администратора — показываем форму входа (после входа страница перезагрузится)
    if (!A.token || !A.token("admin")) {
      A.protect("admin", true);
      return;
    }
    A.dataGet().then(async function (res) {
        if (res && res.ok && res.payload) {
          window.OTP_DATA = res.payload;
          if (document.getElementById("monthly-results") || document.getElementById("recognition-board")) {
            try {
              const response = await fetch(PREFIX + "assets/data/annual-awards.json?v=20261225", { signal: AbortSignal.timeout(5000) });
              if (!response.ok) throw new Error("HTTP " + response.status);
              const annual = await response.json();
              window.OTP_DATA.awardsCatalog = [...(window.OTP_DATA.awardsCatalog || []).filter(a => !annual.some(b => b.id === a.id)), ...annual];
            } catch (error) {
              console.warn("Ежегодное Признание не загрузилось", error);
              window.OTP_DATA.annualUnavailable = true;
            }
          }
          loadScripts(["common.js", "cloud.js", "shift-details.js", "hr.js", "live-schedule.js", "publication.js", "status-delegate.js", "main.js", "monthly-results.js", "shift-requests.js"], function () {
            if (document.getElementById("hr-sec")) {
              var perks = document.createElement("script");
              perks.src = PREFIX + "assets/js/perks.js?v=20261224-1";
              document.body.appendChild(perks);
            }
          });
          return;
        }
        if (res && (res.error === "auth" || res.error === "forbidden")) {
          showError("Нужен пароль администратора. Обновите страницу и войдите снова.");
          return;
        }
        if (res && res.error === "empty") {
          showError("Данные сайта ещё не загружены на сервер. Запустите публикацию данных или обратитесь к руководителю.");
          return;
        }
        showError("Сервер не отдал данные. Попробуйте повторить.");
      }).catch(function () { showError("Нет связи с сервером. Проверьте интернет и повторите."); });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
