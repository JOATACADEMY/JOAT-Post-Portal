"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");
const check = (file) => {
  const result = spawnSync(process.execPath, ["--check", path.join(root, file)], {
    encoding: "utf8"
  });
  assert.equal(result.status, 0, `${file} syntax check failed:\n${result.stderr}`);
};

async function testSessionHandling() {
  const store = new Map();
  const redirects = [];
  const message = { textContent: "", dataset: {} };
  const sandbox = {
    window: { location: { replace: (url) => redirects.push(url) } },
    sessionStorage: {
      getItem: (key) => store.has(key) ? store.get(key) : null,
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key)
    },
    document: { getElementById: (id) => id === "message" ? message : null },
    alert: () => {},
    fetch: async () => new Response(JSON.stringify({ error: "expired" }), { status: 401 }),
    Response,
    Date,
    console
  };
  vm.createContext(sandbox);
  vm.runInContext(read("js/app.js"), sandbox, { filename: "js/app.js" });
  const app = sandbox.window.JOAT;

  app.saveSession("test-token", Date.now() + 60_000);
  let httpError;
  try {
    await app.request("https://unit.test");
  } catch (error) {
    httpError = error;
  }
  assert.equal(httpError?.status, 401, "HTTP status must be attached to request errors");

  redirects.length = 0;
  store.clear();
  app.saveSession("test-token", Date.now() + 60_000);
  sandbox.fetch = async () => new Response(JSON.stringify({ error: "expired" }), { status: 401 });
  await app.verifySession();
  assert.equal(store.has("joat_session"), false, "401 must clear the local session");
  assert.deepEqual(redirects, ["login.html"], "401 must redirect to login");

  redirects.length = 0;
  store.clear();
  app.saveSession("test-token", Date.now() + 60_000);
  sandbox.fetch = async () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
  await app.verifySession();
  assert.equal(store.has("joat_session"), false, "403 from session verification must clear the local session");
  assert.deepEqual(redirects, ["login.html"], "403 from session verification must redirect to login");

  redirects.length = 0;
  store.clear();
  app.saveSession("test-token", Date.now() + 60_000);
  sandbox.fetch = async () => { throw new Error("offline"); };
  await app.verifySession();
  assert.equal(store.get("joat_session"), "test-token", "network failure must preserve the session");
  assert.equal(message.dataset.type, "error");
  assert.deepEqual(redirects, []);

  store.clear();
  app.saveSession("test-token", Date.now() + 60_000);
  sandbox.fetch = async () => new Response(JSON.stringify({ error: "server error" }), { status: 500 });
  await app.verifySession();
  assert.equal(store.get("joat_session"), "test-token", "HTTP 500 must preserve the session");
  assert.deepEqual(redirects, []);

  store.clear();
  app.saveSession("test-token", Date.now() + 60_000);
  sandbox.fetch = async () => new Response(JSON.stringify({ account: { id: "acct-1" } }), { status: 200 });
  const valid = await app.verifySession();
  assert.equal(valid.account.id, "acct-1", "valid session response should be returned");
}

async function main() {
  ["js/app.js", "js/auth.js", "js/dashboard.js", "js/learning-tv-config.js", "js/learning-tv.js", "js/xlsx.full.min.js"].forEach(check);
  await testSessionHandling();

  const config = read("supabase/config.toml");
  assert.match(config, /\[functions\.joat-auth\][\s\S]*?verify_jwt\s*=\s*false/);
  assert.match(config, /\[functions\.joat-documents\][\s\S]*?verify_jwt\s*=\s*false/);

  const migrations = fs.readdirSync(path.join(root, "supabase/migrations"))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => read(`supabase/migrations/${name}`));
  const migrationText = migrations.join("\n");
  for (const token of ["portal_accounts", "portal_sessions", "portal_server_now", "portal_batches", "portal_documents", "portal_deliveries", "portal_complaints"]) {
    assert.ok(migrationText.includes(token), `migration missing ${token}`);
  }
  assert.doesNotMatch(migrationText, /\b(drop table|truncate table)\b/i, "migrations must not destroy user data");

  const authFunction = read("supabase/functions/joat-auth/index.ts");
  const documentsFunction = read("supabase/functions/joat-documents/index.ts");
  const dashboard = read("js/dashboard.js");
  for (const action of ["change-password"]) assert.ok(authFunction.includes(`"${action}"`));
  for (const action of ["return", "complaint-create", "complaint-list", "admin-overview", "admin-complaint-update"]) {
    assert.ok(documentsFunction.includes(`case "${action}"`), `backend action missing: ${action}`);
    assert.ok(dashboard.includes(`"${action}"`), `frontend action missing: ${action}`);
  }
  assert.match(dashboard, /app\.auth\("change-password"/);
  assert.match(documentsFunction, /async function validFileContent/);
  assert.match(documentsFunction, /case "return"/);
  assert.match(read("create-owner.ps1"), /Join-Path \$PSScriptRoot/);
  assert.match(dashboard, /documentRequest\("complaint-create"/);
  assert.match(dashboard, /documentRequest\("admin-overview"/);
  assert.match(read("dashboard.html"), /accept="\.xlsx"/);
  assert.doesNotMatch(read("dashboard.html"), /accept="\.pdf,\.xlsx,\.xls"/);
  const dashboardHtml = read("dashboard.html");
  const categoryOptions = [...dashboardHtml.matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)].map(m => [m[1], m[2].trim()]);
  assert.deepEqual(categoryOptions, [
    ["question", "Examination Papers"],
    ["assessment", "Assessment Sheets"],
    ["attendance", "Attendance Sheets"],
    ["prepared", "Online Examination Papers"],
    ["marked", "Marked Examination Scripts"]
  ], "upload dropdown must contain exactly the five agreed categories in order");
  assert.match(dashboard, /form\.set\('type','online_answers'\)/, "online exam answers must use the internal JSON answer type");
  assert.match(dashboard, /original_exam_filename:originalExamFilename/, "online answer JSON must retain the original exam filename");
  assert.match(dashboard, /\["marked", "report", "prepared"\]\.includes\(type\)/, "individual HTML papers must be matched one-to-one to students");
  assert.match(dashboard, /async function submitAnswers\(\)/, "completed online answers must be submitted automatically");
  const onlineExamUi = dashboard.slice(dashboard.indexOf("async function showOnlineExam"), dashboard.indexOf("async function showDocument"));
  assert.doesNotMatch(onlineExamUi, /\bsave\.hidden/, "removed JSON download control must not leave dangling runtime references");
  assert.match(documentsFunction, /"online_answers"/, "backend must accept the internal online-answer category");
  assert.match(dashboard, /source_delivery_id:String\(delivery\.id\)/, "answer JSON must identify its original portal delivery");
  assert.match(documentsFunction, /sourceDeliveryId[\s\S]*sourceDocument\.original_filename/, "backend must bind answers to the original delivered HTML paper");
  assert.match(documentsFunction, /references\[0\] !== teacher\.reference_id/, "answers must return to the issuing teacher");
  assert.match(documentsFunction, /"online_answers", "prepared"/, "prepared HTML papers must be assigned one-to-one");
  assert.match(documentsFunction, /original_filename: originalFilename/, "original filenames must be preserved in document metadata");
  assert.match(documentsFunction, /type === "prepared" && files\.some\(\(file\) => !isExamHtml\(file\)\)/, "online examination category must accept HTML only");
  assert.match(documentsFunction, /\["marked", "report"\]\.includes\(type\) && files\.some\(\(file\) => !isPdf\(file\)\)/, "marked scripts category must accept PDF only");
  const categoryMigration = read("supabase/migrations/20261231000200_document_category_alignment.sql");
  assert.match(categoryMigration, /online_answers/);
  assert.match(categoryMigration, /application\/json/);

  const login = read("login.html");
  const learningTv = read("js/learning-tv.js");
  const learningConfig = read("js/learning-tv-config.js");
  for (const id of ["learningtv", "learningstatus", "learningplayer", "learningtitle", "learningdescription", "learninglist", "learningsearch", "learningprev", "learningnext", "learningrefresh", "learningSound"]) {
    assert.match(login, new RegExp(`id="${id}"`), `login page missing Learning TV element: ${id}`);
  }
  assert.match(login, /js\/learning-tv-config\.js/);
  assert.match(login, /js\/learning-tv\.js/);
  assert.match(learningConfig, /1_SDeylL56ly9DXruGcRWRju0rq913LqiZ0dTp9Et4gI/);
  assert.match(learningConfig, /JOAT%20Learning%20TV/);
  assert.match(learningTv, /headers\.indexOf\("title"\)/);
  assert.match(learningTv, /headers\.indexOf\("link"\)/);
  assert.match(learningTv, /autoplay=1&mute=1/);
  assert.match(learningTv, /ytPlayer\.unMute\(\)/);
  assert.match(learningTv, /onReady:/);
  assert.match(learningTv, /youtube-nocookie\.com\/embed/);
  assert.match(learningTv, /window\.setInterval/);
  assert.match(dashboard, /selectBucket\("outgoing", !allSelected\("outgoing"\)\)/);
  assert.match(dashboard, /selectBucket\("incoming", !allSelected\("incoming"\)\)/);
  assert.match(dashboard, /"admin-user-action"/);
  assert.match(dashboard, /"Suspend user"/);
  assert.match(dashboard, /"Delete user \(archive\)"/);
  assert.match(documentsFunction, /last_login_at/);
  assert.match(documentsFunction, /last_logout_at/);
  assert.match(documentsFunction, /sent_count/);
  assert.match(documentsFunction, /received_count/);

  console.log("PASS: JavaScript syntax checks (6 application files plus XLSX library)");
  console.log("PASS: 401/403 clear session and redirect");
  console.log("PASS: network errors and HTTP 500 preserve session");
  console.log("PASS: valid session response accepted");
  console.log("PASS: custom-token gateway configuration");
  console.log("PASS: database migration prerequisites and non-destructive checks");
  console.log("PASS: frontend/backend actions, five clean document categories, and format validation");
  console.log("PASS: public Learning TV login-page wiring and playlist configuration");
  console.log("PASS: select-all toggle and owner account management wiring");
  console.log("All local checks passed. Live Supabase integration still requires deployment and remote testing.");
}

main().catch((error) => {
  console.error("TEST FAILURE:", error);
  process.exitCode = 1;
});
