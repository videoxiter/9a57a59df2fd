/* Личные привилегии и очередь согласования ОТП. */
(() => {
  "use strict";
  const personal = window.OTP_EMP?.employee;
  const section = window.OTP_SECTION;
  const host = document.getElementById(personal ? "root" : "hr-sec");
  if (!host || document.getElementById("otp-perks")) return;
  const base = window.OTP_BOOT || {};
  const cfg = window.OTP_CLOUD_CFG || (window.OTP_EMP || window.OTP_DATA)?.hrRules?.cloud;
  const slug = personal ? base.slug : "admin";
  const token = () => window.OTP_AUTH.token(slug) || (personal && window.OTP_AUTH.token(personal.id));
  if (!token()) return;
  const dashboard = !personal;
  const catalog = window.OTP_EMP?.awardsCatalog || [];
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const fmt = date => date?.split("-").reverse().join(".") || "";
  const buttons = {
    withdraw:"Отозвать", accept:"Принять подарок", decline:"Отклонить подарок", approve:"Согласовать",
    reject:"Отказать", done:"Выполнено", cancel:"Отменить согласование"
  };
  const labels = {gift:"Ждёт ответа коллеги",pending:"На согласовании",approved:"Согласовано",done:"Выполнено",
    rejected:"Отклонено",withdrawn:"Отозвано",cancelled:"Отменено"};
  const errors = {
    auth:"Войдите в свою учётную запись заново.", profile:"Нет активного профиля сотрудника.",
    locked:"Проверьте доступность привилегии в профиле.", invalid:"Проверьте дату и параметры. Правка должна отличаться от исходного ответа.",
    used:"Выбор уже занят или этот опрос уже исправлен. Обновите список.", recipient:"Выберите действующего сотрудника.",
    reason:"Укажите причину отказа или отмены.", stale:"Ответ уже изменился. Обновите список.",
    expired:"Дата прошла. Отзовите или отклоните заявку.", closed:"Опрос недоступен для правки. Обновите список.",
    forbidden:"Решение уже принято или действие недоступно. Обновите список."
  };
  const cards = {
    ideal:["Мой идеальный день","LVL 5","Укажите удобную смену и роль. Начало в 10:00 — только дистанционно.","clock"],
    free:["Неприкосновенная дата","hero","Оставьте один выходной без дополнительного дежурства.","calendar-check"],
    early:["Не буди меня","stability","Попросите исключить раннюю смену на одну дату.","sun-horizon"],
    late:["Вечер свободен","discipline","Попросите оставить один вечер без поздней смены.","moon"],
    quiet:["Час тишины","pro","Выберите час для своих задач вне общей очереди при наличии замены.","headphones"],
    expert:["Час с экспертом","learning","Запланируйте индивидуальное обучение по выбранной теме.","graduation-cap"],
    retry:["Второй шанс","breakthrough","Измените отправленный ответ после закрытия опроса до утверждения графика.","arrow-counter-clockwise"],
    joker:["Джокер","legend","Выберите одну из семи основных привилегий даже без нужной награды.","star"],
    gift:["Подари коллеге","engagement","Передайте свой выбор коллеге. Его лимит сохранится. Сначала он должен принять подарок.","gift"]
  };
  const names = {hero:"Герой-спасатель",stability:"Стабильность",discipline:"Страж дисциплины",pro:"Профи",
    learning:"Гуру обучения",breakthrough:"Прорыв месяца",legend:"Легенда",engagement:"Командный дух"};
  const shifts = {"1":"1 · 05:00–13:00","2":"2 · 09:00–18:00","3":"3 · 10:00–19:00 · дистанционно",I:"I · 05:00–14:00",II:"II · 08:00–17:00"};
  const box = document.createElement("section");
  box.id = "otp-perks";
  box.className = "otp-perks" + (dashboard ? " wrap" : "");
  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = (base.prefix || "") + "assets/css/perks.css?v=20261224-1";
  document.head.append(css);
  const full = ["lvl","awards"].includes(section);
  if (dashboard) host.after(box);
  const showPanel=full || (section==="hours" && personal?.id==="frolov");
  function mount(){
    if (showPanel && !box.isConnected) {
      const hero=host.querySelector(".p-hero");
      if (hero) hero.after(box);
      else host.before(box);
    }
    badge();
  }
  let state, busy = false, source = "", requestId, timer;
  const option = (v,t,selected=false) => `<option value="${esc(v)}" ${selected?"selected":""}>${esc(t)}</option>`;
  const award = id => catalog.find(a=>a.id===id);
  function badge() {
    const badges = host.querySelector(".p-hero-badges");
    if (!badges || !state) return;
    const favorite = award(state.favorite);
    const old = badges.querySelector(".perk-badge");
    if (!favorite) { old?.remove(); return; }
    if (!old) {
      const node = document.createElement("span");
      node.className = "badge perk-badge";
      node.textContent = "★ " + favorite.title;
      badges.append(node);
    } else old.textContent = "★ " + favorite.title;
  }
  async function rpc(action,data={}) {
    const result = await fetch(cfg.url.replace(/\/$/,"")+"/rest/v1/rpc/otp_perks",{
      method:"POST",headers:{apikey:cfg.key,Authorization:"Bearer "+cfg.key,"Content-Type":"application/json"},
      body:JSON.stringify({p_token:token(),p_action:action,p_data:data}),signal:AbortSignal.timeout(15000)
    });
    if (!result.ok) throw new Error("net");
    const value = await result.json();
    if (!value.ok) throw new Error(value.error);
    return value;
  }
  function message(text) {
    const el = box.querySelector("[role=status]");
    if (el) el.textContent = text;
  }
  async function act(action="list",data={}) {
    if (busy) return;
    busy=true;
    box.setAttribute("aria-busy","true");
    message("Проверяем…");
    try {
      const value=await rpc(action,data);
      state=action==="create" ? await rpc("list") : value;
      if (personal && state.actor!==personal.id) { box.remove(); return; }
      source="";
      render();
      if(action==="create") box.querySelector("#pk-inbox")?.scrollIntoView({block:"nearest"});
      if(action!=="list") message(action==="create" ? "Заявка отправлена. Статус можно проверить ниже." : "Сохранено.");
    } catch (e) {
      if (!box.querySelector("[role=status]")) box.innerHTML='<p role="status"></p><button class="btn btn-ghost" data-refresh>Обновить</button>';
      const text=errors[e.message] || (action==="list" ? "Не удалось загрузить привилегии." : "Ответ не получен. Нажмите «Обновить», чтобы проверить результат.");
      message(text);
      const local=box.querySelector("#perk-error");
      if(local) local.textContent=text;
      else box.querySelector("[role=status]")?.scrollIntoView({block:"nearest"});
    } finally { busy=false; box.removeAttribute("aria-busy"); }
  }
  const descriptions = {off_dates:"Обязательные выходные",weekend_dates:"Дежурства",weekend_time:"Начало",weekend_times:"Время по дням",
    weekend_target:"Желаемое число",weekend_max:"Максимум",weekend_none:"Без выходных смен",weekend_preference:"Предпочтение",
    third_none:"Без третьей смены",third_weeks:"Недели третьей смены",remote_dates:"Дистанционные даты",tania:"Тания",comment:"Комментарий"};
  function answer(v) {
    if (v==null || v==="") return "—";
    if (typeof v==="object") return (Array.isArray(v)?v.join(", "):Object.entries(v).map(([k,t])=>k+" — "+t).join(", ")) || "—";
    return ({true:"Да",false:"Нет",neutral:"Без разницы",more:"Больше",less:"Меньше"})[v] || String(v);
  }
  function request(r,review) {
    const d=r.details, gift=r.source==="gift", mine=r.employee===state.actor, actions=[];
    if (review && !mine && r.recipient!==state.actor) {
      if (r.state==="pending") actions.push("approve","reject");
      if (r.state==="approved") actions.push("done","cancel");
    } else if (!review) {
      if (mine && ["gift","pending"].includes(r.state)) actions.push("withdraw");
      if (!mine && r.state==="gift") actions.push("accept","decline");
    }
    const diff=d.answers ? Object.entries(d.answers).filter(([k,v])=>JSON.stringify(v)!==JSON.stringify(r.original?.[k]))
      .map(([k,v])=>`<li>${esc(descriptions[k])} · ${esc(answer(r.original?.[k]))} → ${esc(answer(v))}</li>`).join("") : "";
    return `<article class="pk-row" data-id="${esc(r.id)}">
      <div class="pk-line"><strong>${gift?"Подарок · ":r.source==="joker"?"Джокер · ":""}${esc(cards[r.benefit]?.[0])}</strong>
      <span class="pk-tag">${esc(labels[r.state])}</span></div>
      <div>${esc(r.sender)}${gift?" → "+esc(r.beneficiary):""} · выбор за ${fmt(r.period.slice(0,7))}</div>
      <p>${esc([fmt(d.date||d.month),shifts[d.shift],d.role,d.time,d.note].filter(Boolean).join(" · "))}</p>
      ${diff?`<ul>${diff}</ul>`:""}
      ${r.decided_by?`<small>Решение · ${r.decided_by==="admin"?"Руководитель":"Павел Фролов"}</small>`:""}
      ${r.reason?`<p>${esc(r.reason)}</p>`:""}
      ${review && actions.length?'<label>Комментарий к решению<input maxlength="500" placeholder="Обязателен при отказе или отмене"></label>':""}
      <div class="pk-line">${actions.map((k,i)=>`<button data-decision="${k}" class="btn ${i || k==="withdraw"?"btn-ghost":"btn-primary"}">${buttons[k]}</button>`).join("")}</div>
      <details><summary>История заявки</summary>${r.history.map(h=>`<p>${new Date(h.at).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} МСК · ${esc(labels[h.state])} · ${esc(h.actor==="admin"?"Руководитель":h.actor==="frolov"?"Павел Фролов":h.actor===r.employee?r.sender:r.beneficiary)} ${esc(h.reason)}</p>`).join("")}</details>
    </article>`;
  }
  function render(){
    badge();
    if(!box.isConnected)return;
    const mine=state.requests.filter(r=>[r.employee,r.recipient].includes(state.actor));
    const taken=mine.find(r=>r.employee===state.actor && r.period.startsWith(state.period) && ["gift","pending","approved","done"].includes(r.state));
    const queue=state.requests.filter(r=>![r.employee,r.recipient].includes(state.actor) && r.state!=="gift");
    const pending=queue.filter(r=>["pending","approved"].includes(r.state));
    const history=queue.filter(r=>!pending.includes(r));
    const fav=catalog.filter(a=>state.awards.includes(a.id));
    const available=[],locked=[];
    Object.entries(cards).forEach(([id,[title,key,desc,icon]])=>{
      const unlocked=id==="ideal"?state.level>=5:state.awards.includes(key);
      const reason=!unlocked?"Откроется · "+(names[key]||key):taken?"Выбор занят":id==="retry"&&!state.polls.length?"Нет закрытого опроса для правки":id==="gift"&&!state.roster.length?"Нет доступных коллег":"";
      (unlocked?available:locked).push(`<article class="pk-card" ${!unlocked?"data-locked":""}>
        <small><i class="ph ph-${icon}" aria-hidden="true"></i> ${esc(names[key]||key)}</small>
        <h3>${title}</h3><p>${desc}</p>
        ${reason?`<span class="pk-note">${esc(reason)}</span>`:`<button class="btn btn-primary" data-use="${id}" aria-label="Использовать · ${title}">Использовать</button>`}
      </article>`);
    });
    box.innerHTML=`<div class="pk-line"><h2>${dashboard?"Привилегии":"Мои привилегии"}</h2><button class="btn btn-ghost" data-refresh>Обновить</button></div>
      <p role="status" aria-live="polite"></p>
      ${state.manager?`<details class="pk-review" ${pending.length || dashboard?"open":""}><summary>Согласование · ${pending.length} в работе</summary>
        <p>Достаточно одного решения. Учитывайте пожелания в графике вручную. Одобрение правки опроса сразу обновит ответ.</p>
        ${pending.map(r=>request(r,true)).join("")||"<p>Новых заявок нет.</p>"}
        ${history.length?`<details><summary>Архив решений · ${history.length}</summary>${history.map(r=>request(r,true)).join("")}</details>`:""}</details>`:""}
      ${full?`<div class="pk-line"><strong>${fmt(state.period)} · доступно ${taken?0:1} из 1</strong>
        <span>Обновляется 1-го числа по Москве</span></div>
        <p>Один выбор на все привилегии. При отказе или отзыве он вернётся в исходный месяц. Ачивки сохранятся.</p>
        <div class="pk-fav"><label>★ Любимая ачивка · без ограничений<select id="pk-favorite">
          ${option("","Без значка")}${fav.map(a=>option(a.id,a.title,state.favorite===a.id)).join("")}</select></label>
          <button class="btn btn-ghost" data-favorite ${fav.length?"":"disabled"}>Сохранить в профиле</button></div>
        <div id="pk-inbox">${mine.filter(r=>["gift","pending","approved"].includes(r.state)).map(r=>request(r,false)).join("")}</div>
        <div id="pk-editor"></div>
        ${available.length?`<div class="pk-grid">${available.join("")}</div>`:"<p>Для ежемесячного выбора нужна подходящая награда или LVL 5.</p>"}
        ${locked.length?`<details><summary>Как открыть остальные привилегии · ${locked.length}</summary><div class="pk-grid">${locked.join("")}</div></details>`:""}
        <details><summary>История моих заявок</summary>${mine.filter(r=>!["gift","pending","approved"].includes(r.state)).map(r=>request(r,false)).join("")||"<p>Пока нет завершённых заявок.</p>"}</details>`:""}`;
  }
  function edit(kind,recipient="",pollId=""){
    const editor=box.querySelector("#pk-editor");
    const gift=source==="gift", joker=source==="joker", timed=["quiet","expert"].includes(kind);
    const list=Object.keys(cards).slice(0,7).filter(k=>!gift || !["ideal","retry"].includes(k));
    const poll=state.polls.find(p=>p.id===pollId)||state.polls[0];
    const select=(name,label,opts)=>`<label>${label}<select name="${name}" required>${opts}</select></label>`;
    const max=new Date(Date.parse(state.today)+180*86400000).toISOString().slice(0,10);
    editor.innerHTML=`<div class="pk-line"><h3>${cards[source][0]}</h3><button class="btn btn-ghost" data-close>Назад</button></div>
      <form class="pk-fields">
      ${gift?select("recipient","Кому подарить",option("","Выберите коллегу")+state.roster.map(p=>option(p.slug,p.name,p.slug===recipient)).join("")):""}
      ${gift||joker?select("kind","Привилегия",list.map(k=>option(k,cards[k][0],k===kind)).join("")):""}
      ${kind==="retry" ? (poll ? select("poll","Закрытый опрос",state.polls.map(p=>option(p.id,fmt(p.month),p.id===poll.id)).join("")):"<p>Нет закрытого опроса с вашим ответом до утверждения графика.</p>"):`
      <label>Дата<input name="date" type="date" min="${state.today}" max="${max}" required></label>
      ${kind==="ideal"?select("shift","Смена",Object.entries(shifts).map(([v,l])=>option(v,l)).join(""))+select("role","Желаемая роль",option("ALL","ALL · общая очередь")+option("OLD","OLD · небольшие заявки")+option("С10","С10 · сервисные задачи")):""}
      ${timed?'<label>Начало часа по Москве<input type="time" required name="time"></label>':""}
      <label>${timed?"Тема или задача":"Комментарий"}<input name="note" maxlength="500" ${timed?"required":""}></label>
      <p class="pk-wide">${cards[kind][2]} Январь 2027 исключён. Руководитель проверит возможность выполнения. График автоматически не меняется.</p>
      <button class="btn btn-primary">${gift?"Отправить подарок":"Отправить на согласование"}</button>`}
      </form><div id="pk-poll"></div><p role="alert" id="perk-error"></p>`;
    const form=editor.querySelector("form");
    const value=name=>form.elements.namedItem(name)?.value;
    const submit=details=>act("create",{id:requestId,period:state.period,source,benefit:kind,recipient:value("recipient"),details});
    form.onchange=e=>{
      if(["kind","poll"].includes(e.target.name)) edit(value("kind")||kind,value("recipient"),value("poll"));
      if(kind==="ideal"){
        const c=form.querySelector('option[value="С10"]');
        c.disabled=value("shift")!=="3";
        if(c.disabled && c.selected) form.elements.role.value="ALL";
      }
    };
    if(kind==="ideal") form.elements.shift.dispatchEvent(new Event("change",{bubbles:true}));
    form.onsubmit=e=>{
      e.preventDefault();
      if(kind==="retry")return;
      const details=Object.fromEntries(new FormData(form));
      if(details.date.startsWith("2027-01")) {
        editor.querySelector("#perk-error").textContent="Январь 2027 исключён. Выберите другую дату.";return;
      }
      if(kind==="free" && ![0,6].includes(new Date(details.date+"T12:00Z").getUTCDay()) &&
        !["01-01","01-02","01-07","02-23","03-08","05-01","05-09","06-12","11-04","12-31"].includes(details.date.slice(5))){
        editor.querySelector("#perk-error").textContent="Выберите выходной или праздничный день.";return;
      }
      submit(details);
    };
    if(kind==="retry" && poll) {
      const area=editor.querySelector("#pk-poll");
      const fail=()=>{area.textContent="Не удалось загрузить форму. Обновите страницу.";};
      if(!window.otpPerkPoll) fail();
      else window.otpPerkPoll(area,{ok:true,poll,answers:poll.answers,
        submit:answers=>submit({poll:poll.id,before:poll.answers,answers})}).catch(fail);
    }
    editor.querySelector("button").focus({preventScroll:true});
    editor.scrollIntoView({block:"start"});
  }
  box.addEventListener("click",event=>{
    const button=event.target.closest("button");
    if(!button || busy) return;
    if(button.hasAttribute("data-refresh")) return act();
    if(button.hasAttribute("data-favorite")) return act("favorite",{award:box.querySelector("#pk-favorite").value});
    if(button.hasAttribute("data-close")) { source="";render();return; }
    if(button.dataset.use){
      source=button.dataset.use;requestId=crypto.randomUUID();
      edit(source==="gift"?"free":source==="joker"?"ideal":source);
    }
    if(button.dataset.decision){
      const row=button.closest("[data-id]");
      const reason=row.querySelector("input")?.value.trim();
      if(["reject","cancel"].includes(button.dataset.decision) && !reason){
        const field=row.querySelector("input");field.setCustomValidity(errors.reason);field.reportValidity();
        field.oninput=()=>field.setCustomValidity("");return;
      }
      act(button.dataset.decision,{id:row.dataset.id,reason});
    }
  });
  if(personal) { mount(); new MutationObserver(mount).observe(host,{childList:true}); }
  if(box.isConnected) box.innerHTML='<p role="status">Загружаем привилегии…</p>';
  if(!dashboard && !showPanel) { act("badge");return; }
  act();
  window.addEventListener("focus",()=>{
    clearTimeout(timer);
    timer=setTimeout(()=>{if(!source && box.isConnected && ![...box.querySelectorAll("input")].some(i=>i.value)) act();},300);
  });
})();
