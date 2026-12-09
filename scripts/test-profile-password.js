/* Проверка формы смены пароля без рабочих пользователей и сети. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const code = fs.readFileSync("assets/js/profile.js", "utf8");
const begin = code.indexOf('    const passBtn = document.getElementById("self-pass-save");');
const end = code.indexOf('    document.querySelectorAll("#set-themes .set-opt")', begin);
assert.ok(begin >= 0 && end > begin);

function flow({ unavailable = false, foreign = false } = {}) {
  let save;
  const messages = [], writes = [];
  const fields = {
    "self-pass-save": { disabled: false, addEventListener(_type, fn) { save = fn; } },
    "self-pass1": { value: "NewPass6" },
    "self-pass2": { value: "NewPass6" },
  };
  const AUTH = {
    token: id => id === "test-page" || id === "admin",
    session: async () => ({ slug: foreign ? "other" : "test" }),
    selfUpdate: async (...args) => {
      writes.push(args);
      if (unavailable) throw new Error("offline");
      return { ok: true };
    },
  };
  vm.runInNewContext(code.slice(begin, end), {
    emp: { id: "test", slug: "test-page" }, AUTH,
    document: { getElementById: id => fields[id] },
    selfSay: (text, ok) => messages.push([text, ok]),
  });
  return { save, fields, messages, writes };
}

(async () => {
  const personal = flow();
  await personal.save();
  assert.deepEqual(personal.writes, [["test-page", "NewPass6", null]]);
  assert.equal(personal.fields["self-pass1"].value, "");
  assert.equal(personal.messages[0][1], true);

  const other = flow({ foreign: true });
  await other.save();
  assert.equal(other.writes.length, 0);
  assert.match(other.messages[0][0], /Войдите/);

  const offline = flow({ unavailable: true });
  await offline.save();
  assert.ok(!offline.fields["self-pass-save"].disabled);
  assert.match(offline.messages[0][0], /подключение/);

  const short = flow();
  short.fields["self-pass1"].value = short.fields["self-pass2"].value = "five5";
  await short.save();
  assert.equal(short.writes.length, 0);
  assert.match(short.messages[0][0], /6 символов/);
  console.log("Проверены личная и чужая сессии, короткий пароль и сетевой сбой.");
})().catch(err => { console.error(err); process.exitCode = 1; });
