#!/usr/bin/env node
/**
 * 개발 문서 관리 CLI — 담당 세션이 매핑된 역할·작업 기준으로 요청을 조회하고 처리 결과를 기록한다.
 * 관리자 화면에는 명령 실행 버튼이 없다. 화면은 요청·담당·결과를 관리하고, 실행은 이 CLI(또는 사람)가 한다.
 *
 * 원본 선택
 *   기본: 로컬 파일 저장소(~/.vibe-dev-docs/store.json, DEV_DOCS_LOCAL_STORE로 변경) — 개발 서버 시험 모드와 같은 원본
 *   DEV_DOCS_STORE=supabase: NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SECRET_KEY(service_role)로 운영 DB의 dev_docs_commit 호출
 *
 * 사용 예
 *   node scripts/dev-docs.mjs init --member <관리자 user id>
 *   node scripts/dev-docs.mjs requests --role CC-TESTER-01 --status open
 *   node scripts/dev-docs.mjs claim REQ-… --as CC-TESTER-01
 *   node scripts/dev-docs.mjs complete REQ-… --as CC-TESTER-01 --evidence "커밋 abc1234, 시험 322 통과"
 *   node scripts/dev-docs.mjs proposal-apply REQ-… --as CC-TESTER-01 [--evidence "…"]
 *   node scripts/dev-docs.mjs tasks --role CC-FRONT-01
 *   node scripts/dev-docs.mjs task-add --id HOME-09 --title "…" --program HOME --role CC-FRONT-01 [--approval]
 *   node scripts/dev-docs.mjs task-move HOME-09 --to in_progress --as CC-FRONT-01
 *   node scripts/dev-docs.mjs deploy HOME-09 --state deployed --ref dpl_xxx --as CX-MASTER-01
 * 같은 명령을 다시 실행해도 처리 키(명령·대상·버전)가 같아 기록이 중복되지 않는다.
 */
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// TS 직접 실행 경고(타입 제거·모듈 형식 추정)는 숨기고 나머지 경고만 보인다.
process.removeAllListeners("warning");
process.on("warning", (w) => {
  if (w.name === "ExperimentalWarning" || w.code === "MODULE_TYPELESS_PACKAGE_JSON") return;
  console.error(String(w));
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// 확장자 없는 상대 import를 .ts로 찾는다(Node 타입 제거 실행).
registerHooks({
  resolve(spec, ctx, next) {
    if ((spec.startsWith("./") || spec.startsWith("../")) && !path.extname(spec) && ctx.parentURL?.endsWith(".ts")) {
      const cand = new URL(`${spec}.ts`, ctx.parentURL);
      if (existsSync(fileURLToPath(cand))) return next(cand.href, ctx);
    }
    return next(spec, ctx);
  },
});

const mod = (p) => import(pathToFileURL(path.join(ROOT, p)).href);
const { FileStore } = await mod("src/server/dev-docs/file-store.ts");
const svc = await mod("src/server/dev-docs/service.ts");
const { cliInbox, taskReadyForCli } = await mod("src/server/dev-docs/inbox.ts");
const { readGuideDoc, writeGuideDoc } = await mod("src/server/dev-docs/guidelines.ts");
const { TASK_STATUS_LABEL, REQUEST_STATUS_LABEL, REQUEST_TYPE_LABEL, DEPLOY_LABEL } = await mod("src/server/dev-docs/model.ts");

function args(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      opt[k] = opt[k] === undefined ? v : [].concat(opt[k], v);
    } else pos.push(a);
  }
  return { pos, opt };
}

async function openStore() {
  if (process.env.DEV_DOCS_STORE === "supabase") {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY;
    if (!url || !key) throw new Error("DEV_DOCS_STORE=supabase에는 NEXT_PUBLIC_SUPABASE_URL과 SUPABASE_SECRET_KEY가 필요합니다(값은 출력하지 않습니다).");
    const { createClient } = await import("@supabase/supabase-js");
    const { SupabaseStore } = await mod("src/server/dev-docs/supabase-store.ts");
    return new SupabaseStore(createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }));
  }
  return new FileStore();
}

const { pos, opt } = args(process.argv.slice(2));
const cmd = pos[0];
const store = await openStore();
const projectId = opt.project || "vibe";
const fail = (m) => {
  console.error(`오류: ${m}`);
  process.exit(1);
};

async function ctxAs() {
  const project = await svc.getProject(store, projectId);
  if (!project) fail(`프로젝트 ${projectId}가 등록되지 않았습니다. 먼저 init을 실행하세요.`);
  const actor = opt.as;
  if (!actor || actor === true) fail("--as <역할 ID>가 필요합니다.");
  if (!project.roles.some((r) => r.id === actor)) fail(`등록되지 않은 역할입니다: ${actor} (등록: ${project.roles.map((r) => r.id).join(", ")})`);
  return { store, projectId, actor };
}
const keyFor = (...parts) => (typeof opt.key === "string" ? opt.key : `cli:${parts.join(":")}`);
const out = (v) => console.log(JSON.stringify(v, null, 1));
const docIo = {
  read: (p) => {
    const r = readGuideDoc(p, ROOT);
    return r.ok ? { text: r.text, hash: r.hash } : null;
  },
  write: (p, t) => writeGuideDoc(p, t, ROOT),
};

try {
  switch (cmd) {
    case "init": {
      const file = typeof opt["project-file"] === "string" ? opt["project-file"] : "docs/dev-management/project.json";
      const p = JSON.parse(readFileSync(path.join(ROOT, file), "utf8"));
      const members = [].concat(opt.member ?? []).filter((m) => typeof m === "string");
      const existing = await svc.getProject(store, p.id);
      const memberIds = [...new Set([...(existing?.memberIds ?? []), ...members])];
      if (memberIds.length === 0) fail("--member <관리자 user id>가 필요합니다(관리자 혼자 운영해도 1명 이상).");
      await store.commit(p.id, [{ kind: "upsert_project", project: { id: p.id, name: p.name, roles: p.roles, programs: p.programs, memberIds } }]);
      console.log(`프로젝트 ${p.id} 등록: 역할 ${p.roles.length}개, 프로그램 ${p.programs.length}개, 구성원 ${memberIds.length}명 (${store.kind})`);
      break;
    }
    case "tasks": {
      const list = (await store.listTasks(projectId)).filter((t) => (!opt.role || t.role === opt.role) && (!opt.status || t.status === opt.status));
      for (const t of list) console.log(`${t.id}\t${TASK_STATUS_LABEL[t.status]}\t${t.role}\tv${t.version}\t${t.title}${t.status === "done" ? `\t${DEPLOY_LABEL[t.deploy]}` : ""}`);
      if (!list.length) console.log("해당 작업이 없습니다.");
      break;
    }
    case "requests": {
      const list = (await store.listRequests(projectId)).filter(
        (r) => (!opt.role || r.targetRole === opt.role) && (!opt.status || r.status === opt.status) && (!opt.task || r.taskId === opt.task),
      );
      for (const r of list) console.log(`${r.id}\t${REQUEST_TYPE_LABEL[r.type]}\t${REQUEST_STATUS_LABEL[r.status]}\t대상 ${r.targetRole}\t작업 ${r.taskId ?? "-"}\tv${r.version}\t${r.title}`);
      if (!list.length) console.log("해당 요청이 없습니다.");
      break;
    }
    case "inbox": {
      const role = opt.role;
      const project = await svc.getProject(store, projectId);
      if (typeof role !== "string" || role === "admin" || !project?.roles.some((r) => r.id === role)) {
        fail("CLI 담당 역할을 --role로 지정하세요.");
      }
      let seen = new Set();
      const show = async () => {
        const [tasks, requests] = await Promise.all([store.listTasks(projectId), store.listRequests(projectId)]);
        const items = cliInbox(role, tasks, requests);
        if (opt.watch !== true) { out(items); return; }
        const next = new Set();
        for (const item of items) {
          const key = `${item.kind}:${item.id}:${item.version}`;
          next.add(key);
          if (!seen.has(key)) console.log(JSON.stringify(item));
        }
        seen = next;
      };
      await show();
      while (opt.watch === true) {
        await delay(15000);
        await show();
      }
      break;
    }
    case "start-approved": {
      const ctx = await ctxAs();
      const task = await svc.getTask(ctx, pos[1]);
      if (task.role !== ctx.actor || ctx.actor === "admin") fail("본인에게 배정된 작업만 착수할 수 있습니다.");
      const tasks = await store.listTasks(projectId);
      if (!taskReadyForCli(task, tasks)) fail("승인되고 선행 작업이 끝난 예정 작업만 착수할 수 있습니다.");
      const result = await svc.transitionTask(ctx, task.id, task.version, { to: "in_progress" }, keyFor("start-approved", task.id, task.version));
      console.log(`${result.replayed ? "이미 착수됨" : "착수 기록"}: ${task.id}`);
      break;
    }
    case "request": {
      const ctx = { store, projectId, actor: "cli" };
      out(await svc.getRequest(ctx, pos[1]));
      break;
    }
    case "claim": {
      const ctx = await ctxAs();
      const r = await svc.getRequest(ctx, pos[1]);
      if (r.targetRole !== ctx.actor || r.type === "approval") fail("본인에게 배정된 실행 요청만 맡을 수 있습니다.");
      const res = await svc.claimRequest(ctx, r.id, r.version, keyFor("claim", r.id, ctx.actor));
      console.log(`${res.replayed ? "이미 처리됨(재실행)" : "맡음"}: ${r.id} → ${REQUEST_STATUS_LABEL[res.value.status]} (담당 ${res.value.handler})`);
      break;
    }
    case "complete": {
      const ctx = await ctxAs();
      const r = await svc.getRequest(ctx, pos[1]);
      const res = await svc.completeRequest(ctx, r.id, r.version, String(opt.evidence ?? ""), keyFor("complete", r.id));
      console.log(`${res.replayed ? "이미 처리됨(재실행)" : "완료 기록"}: ${r.id} · 근거: ${res.value.resultEvidence}`);
      break;
    }
    case "reject": {
      const ctx = await ctxAs();
      const r = await svc.getRequest(ctx, pos[1]);
      const res = await svc.rejectRequest(ctx, r.id, r.version, String(opt.reason ?? ""), keyFor("reject", r.id));
      console.log(`${res.replayed ? "이미 처리됨(재실행)" : "반려 기록"}: ${r.id}`);
      break;
    }
    case "proposal-apply": {
      const ctx = await ctxAs();
      const r = await svc.getRequest(ctx, pos[1]);
      const res = await svc.applyProposal(ctx, r.id, r.version, docIo, String(opt.evidence ?? ""), keyFor("apply", r.id));
      console.log(`${res.outcome === "applied" ? "반영" : "충돌(덮어쓰지 않음)"}: ${r.id} · ${res.value.resultEvidence}`);
      if (res.outcome === "conflict") process.exitCode = 2;
      break;
    }
    case "task-add": {
      const ctx = await ctxAs();
      const res = await svc.createTask(
        ctx,
        {
          id: String(opt.id ?? ""),
          title: String(opt.title ?? ""),
          program: String(opt.program ?? ""),
          role: String(opt.role ?? ""),
          session: typeof opt.session === "string" ? opt.session : "",
          scope: typeof opt.scope === "string" ? opt.scope : "",
          acceptance: typeof opt.acceptance === "string" ? opt.acceptance : "",
          nextStep: typeof opt.next === "string" ? opt.next : "",
          needsApproval: opt.approval === true,
        },
        keyFor("task-add", String(opt.id)),
      );
      console.log(`${res.replayed ? "이미 등록됨(재실행)" : "등록"}: ${res.value.id} ${TASK_STATUS_LABEL[res.value.status]}`);
      break;
    }
    case "task-move": {
      const ctx = await ctxAs();
      const t = await svc.getTask(ctx, pos[1]);
      const to = String(opt.to ?? "");
      if (t.status === to) {
        console.log(`이미 처리됨(재실행): ${t.id}는 이미 ${TASK_STATUS_LABEL[to]} 상태입니다.`);
        break;
      }
      const links = [].concat(opt.link ?? []).filter((l) => typeof l === "string");
      const tr =
        to === "blocked"
          ? { to, reason: String(opt.reason ?? ""), resumeCondition: String(opt.resume ?? "") }
          : to === "done"
            ? { to, reviewer: String(opt.reviewer ?? ctx.actor), resultLinks: links }
            : to === "in_review"
              ? { to, resultLinks: links }
              : { to };
      const res = await svc.transitionTask(ctx, t.id, t.version, tr, keyFor("move", t.id, t.version, to), typeof opt.note === "string" ? opt.note : "");
      console.log(`${res.replayed ? "이미 처리됨(재실행)" : "변경"}: ${t.id} ${TASK_STATUS_LABEL[t.status]} → ${TASK_STATUS_LABEL[res.value.status]}`);
      break;
    }
    case "deploy": {
      const ctx = await ctxAs();
      const t = await svc.getTask(ctx, pos[1]);
      if (t.deploy === opt.state && t.deployRef === String(opt.ref ?? "")) {
        console.log(`이미 처리됨(재실행): ${t.id}는 이미 ${DEPLOY_LABEL[t.deploy]} ${t.deployRef}입니다.`);
        break;
      }
      const res = await svc.setDeploy(ctx, t.id, t.version, String(opt.state ?? ""), String(opt.ref ?? ""), keyFor("deploy", t.id, t.version, String(opt.state)));
      console.log(`${res.replayed ? "이미 처리됨(재실행)" : "배포 상태"}: ${t.id} → ${DEPLOY_LABEL[res.value.deploy]} ${res.value.deployRef}`);
      break;
    }
    default:
      console.log("명령: init | inbox | start-approved | tasks | requests | request | claim | complete | reject | proposal-apply | task-add | task-move | deploy (파일 머리 주석 참고)");
  }
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
