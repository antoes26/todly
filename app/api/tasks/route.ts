import { authContext, getAppUser } from "../../../lib/auth-context";
import { database, metadataStatement, readState, readTask, save, todayInRome, type AreaSettings, type Task } from "../../../lib/task-store";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function json(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "private, no-store, max-age=0");
  headers.set("Vary", "Cookie");
  return Response.json(body, { ...init, headers });
}

export async function GET() {
  // Read the data at the same time as the identity check; the early read is used only if the verified user is the same person.
  const started = Date.now();
  const peekId = authContext().peekUserId;
  const early = peekId ? readState(peekId) : null;
  early?.catch(() => undefined);
  const user = await getAppUser();
  const authMs = Date.now() - started;
  if (!user) return json({ error: "Accedi per continuare." }, { status: 401 });
  try {
    const state = await (early && peekId === user.userId ? early : readState(user.userId));
    return json({ userId: user.userId, displayName: user.fullName ?? user.email, tasks: state.tasks, areaSettings: state.settings, projects: state.projects, areaOrder: state.areaOrder },
      { headers: { "Server-Timing": `auth;dur=${authMs}, total;dur=${Date.now() - started}` } });
  } catch (error) { console.error("TodlyCodex tasks unavailable", error); return json({ error: "Non riesco a caricare le attività. Riprova tra poco." }, { status: 503 }); }
}

export async function POST(request: Request) {
  const user = await getAppUser(); if (!user) return json({ error: "Accedi per continuare." }, { status: 401 });
  try {
    const payload = await request.json() as Partial<Task> & { action?: string; from?: string; to?: string; name?: string; value?: boolean; color?: string; id?: string; order?: unknown; index?: unknown };
    if (payload.action === "createTodlyProject") {
      const name = typeof payload.name === "string" ? payload.name.trim().slice(0,80) : "";
      if (!name) return json({error:"Inserisci il nome del progetto."},{status:400});
      const state = await readState(user.userId);
      if (state.projects.some(p=>p.name.toLocaleLowerCase("it")===name.toLocaleLowerCase("it"))) return json({error:"Progetto già presente."},{status:409});
      const item = {kind:"todlyProject",id:crypto.randomUUID(),name,description:"",areaNames:[] as string[],createdAt:new Date().toISOString()};
      await metadataStatement(user.userId,`todly-project:${item.id}`,item).run();
      return json({project:item},{status:201});
    }
    if (payload.action === "addAreaToTodlyProject" || payload.action === "removeAreaFromTodlyProject") {
      const state = await readState(user.userId);
      const item = state.projects.find(p=>p.id===payload.id);
      const area = typeof payload.from === "string" ? payload.from.trim() : "";
      if (!item) return json({error:"Progetto non trovato."},{status:404});
      if (!area || (!state.tasks.some(t=>t.project===area) && !Object.hasOwn(state.settings,area)) || state.settings[area]?.deleted) return json({error:"Area non trovata."},{status:404});
      const existing = item.areaNames??[];
      const adding = payload.action==="addAreaToTodlyProject";
      // Optional position (drag and drop): the area is placed at that index, also when it is already in the project.
      const without = existing.filter(n=>n!==area);
      const index = typeof payload.index==="number"&&Number.isInteger(payload.index) ? Math.max(0,Math.min(payload.index,without.length)) : null;
      const areaNames = !adding ? without : index===null ? (existing.includes(area) ? existing : [...existing,area]) : [...without.slice(0,index),area,...without.slice(index)];
      // An area belongs to at most one project: moving it removes the previous membership.
      const statements = state.projects.filter(p=>p.id!==item.id && adding && (p.areaNames??[]).includes(area))
        .map(p=>metadataStatement(user.userId,`todly-project:${p.id}`,{...p,kind:"todlyProject",areaNames:(p.areaNames??[]).filter(n=>n!==area)}));
      const updated = {...item,kind:"todlyProject",areaNames};
      statements.push(metadataStatement(user.userId,`todly-project:${item.id}`,updated));
      await database().batch(statements);
      return json({project:updated});
    }
    if (payload.action === "reorderAreas") {
      if (!Array.isArray(payload.order) || payload.order.length > 1000) return json({error:"Ordine non valido."},{status:400});
      const order = [...new Set(payload.order.filter((n): n is string => typeof n === "string").map(n=>n.trim()).filter(n=>n && n.length<=80))];
      await metadataStatement(user.userId,"area-order",{kind:"areaOrder",order}).run();
      return json({areaOrder:order});
    }
    if (["renameTodlyProject","pinTodlyProject","archiveTodlyProject"].includes(payload.action??"")) {
      const state = await readState(user.userId);
      const item = state.projects.find(p=>p.id===payload.id);
      if (!item) return json({error:"Progetto non trovato."},{status:404});
      let updated = {...item,kind:"todlyProject"};
      if (payload.action==="renameTodlyProject") {
        const name=typeof payload.name==="string"?payload.name.trim():"";
        if (!name || name.length>80) return json({error:"Nome non valido (massimo 80 caratteri)."},{status:400});
        if (state.projects.some(p=>p.id!==item.id&&p.name.toLocaleLowerCase("it")===name.toLocaleLowerCase("it"))) return json({error:"Esiste già un progetto con questo nome."},{status:409});
        updated={...updated,name};
      } else if (payload.action==="pinTodlyProject") updated={...updated,pinned:payload.value===true};
      else updated={...updated,archived:payload.value===true,pinned:payload.value===true?false:item.pinned};
      await metadataStatement(user.userId,`todly-project:${item.id}`,updated).run();
      return json({project:updated});
    }
    if (payload.action === "deleteTodlyProject") {
      const state = await readState(user.userId);
      const item = state.projects.find(p=>p.id===payload.id);
      if (!item) return json({error:"Progetto non trovato."},{status:404});
      await metadataStatement(user.userId,`todly-project:${item.id}`,{...item,kind:"todlyProject",deleted:true}).run();
      return json({ok:true});
    }
    if (payload.action === "createProject") {
      const name = typeof payload.name === "string" ? payload.name.trim() : "";
      if (!name || name.length > 80 || name === "Tutte le aree") return json({ error: "Inserisci un nome di massimo 80 caratteri." }, { status: 400 });
      if (typeof payload.color !== "string" || !/^#[0-9a-f]{6}$/i.test(payload.color)) return json({ error: "Scegli un colore valido." }, { status: 400 });
      const state = await readState(user.userId);
      // Reserve historical names as well: reusing aliases or tombstones could revive old tasks.
      if (state.tasks.some(t => t.project.toLocaleLowerCase("it") === name.toLocaleLowerCase("it")) || Object.keys(state.settings).some(n => n.toLocaleLowerCase("it") === name.toLocaleLowerCase("it")) || [...state.renames.keys()].some(n => n.toLocaleLowerCase("it") === name.toLocaleLowerCase("it"))) return json({ error: "Questo nome è già utilizzato. Scegline un altro." }, { status: 409 });
      const settings: AreaSettings = { color: payload.color.toLowerCase() };
      const parent = payload.projectId ? state.projects.find(p => p.id === payload.projectId && !p.archived) : undefined;
      if (payload.projectId && !parent) return json({ error: "Progetto non trovato." }, { status: 404 });
      const areaStatement = metadataStatement(user.userId, `area-settings:${name}`, { kind: "areaSettings", name, settings });
      if (parent) {
        const updated = { ...parent, kind: "todlyProject", areaNames: [...new Set([...(parent.areaNames ?? []), name])] };
        await database().batch([areaStatement, metadataStatement(user.userId, `todly-project:${parent.id}`, updated)]);
        return json({ project: name, settings, parent: updated }, { status: 201 });
      }
      await areaStatement.run();
      return json({ project: name, settings }, { status: 201 });
    }
    if (payload.action && ["renameProject", "pinProject", "archiveProject", "deleteProject"].includes(payload.action)) {
      const state = await readState(user.userId);
      const from = typeof payload.from === "string" ? payload.from.trim() : typeof payload.name === "string" ? payload.name.trim() : "";
      if (state.settings[from]?.deleted || (!state.settings[from] && !state.tasks.some(t => t.project === from))) return json({ error: "Area non trovata." }, { status: 404 });
      const settings = { ...state.settings[from] };
      if (payload.action === "renameProject") {
        const to = typeof payload.to === "string" ? payload.to.trim() : "";
        if (!to || to.length > 80 || to === from || state.tasks.some(t => t.project === to) || Object.hasOwn(state.settings, to) || state.renames.has(to)) return json({ error: "Scegli un nome diverso, libero e di massimo 80 caratteri." }, { status: 400 });
        const aliases = new Map(state.renames);
        for (const [key] of aliases) if (state.resolve(key) === from) aliases.set(key, to);
        aliases.delete(to); aliases.set(from, to);
        const statements = [...aliases].map(([key, value]) => metadataStatement(user.userId, `section-name:${key}`, { kind: "sectionRename", from: key, to: value }));
        statements.push(database().prepare("DELETE FROM task_records WHERE key = ? AND user_id = ?").bind(`${user.userId}:section-name:${to}`, user.userId));
        statements.push(metadataStatement(user.userId, `area-settings:${to}`, { kind: "areaSettings", name: to, settings }));
        // Projects that contained the area keep it under its new name.
        for (const p of state.projects.filter(p => (p.areaNames ?? []).includes(from)))
          statements.push(metadataStatement(user.userId, `todly-project:${p.id}`, { ...p, kind: "todlyProject", areaNames: [...new Set((p.areaNames ?? []).map(n => n === from ? to : n))] }));
        statements.push(database().prepare("DELETE FROM task_records WHERE key = ? AND user_id = ?").bind(`${user.userId}:area-settings:${from}`, user.userId));
        await database().batch(statements);
        return json({ project: to });
      }
      if (payload.action === "pinProject") settings.pinned = Boolean(payload.value);
      if (payload.action === "archiveProject") { settings.archived = Boolean(payload.value); settings.pinned = false; }
      if (payload.action === "deleteProject") {
        settings.deleted = true;
        // A deleted area must also disappear from every project that contained it.
        const statements = state.projects.filter(p => (p.areaNames ?? []).includes(from))
          .map(p => metadataStatement(user.userId, `todly-project:${p.id}`, { ...p, kind: "todlyProject", areaNames: (p.areaNames ?? []).filter(n => n !== from) }));
        statements.push(metadataStatement(user.userId, `area-settings:${from}`, { kind: "areaSettings", name: from, settings }));
        await database().batch(statements);
        return json({ ok: true });
      }
      await metadataStatement(user.userId, `area-settings:${from}`, { kind: "areaSettings", name: from, settings }).run();
      return json({ ok: true });
    }
    const title = typeof payload.title === "string" ? payload.title.trim() : "";
    if (!title) return json({ error: "Inserisci il nome dell’attività." }, { status: 400 });
    const task: Task = { id: typeof payload.id === "string" && UUID.test(payload.id) ? payload.id : crypto.randomUUID(), title: title.slice(0, 180), description: typeof payload.description === "string" ? payload.description.trim().slice(0, 1200) : "", project: typeof payload.project === "string" && payload.project.trim() ? payload.project.trim().slice(0, 80) : "Personale", category: typeof payload.category === "string" ? payload.category.trim().slice(0, 80) : "", status: "Da iniziare", priority: payload.priority === "Alta" || payload.priority === "Bassa" || payload.priority === "Di routine" ? payload.priority : "Media", dueDate: typeof payload.dueDate === "string" && payload.dueDate ? payload.dueDate : null, createdAt: new Date().toISOString(), isImported: false, projectId: typeof payload.projectId === "string" ? payload.projectId : null };
    await save(user.userId, task); return json({ task }, { status: 201 });
  } catch (error) { console.error("TodlyCodex task save failed", error); return json({ error: "Non riesco a salvare l’attività. Riprova." }, { status: 503 }); }
}

export async function PATCH(request: Request) {
  const user = await getAppUser(); if (!user) return json({ error: "Accedi per continuare." }, { status: 401 });
  try {
    const payload = await request.json() as Partial<Task>;
    if (typeof payload.id !== "string" || typeof payload.title !== "string" || !payload.title.trim()) return json({ error: "Attività non valida." }, { status: 400 });
    const existing = await readTask(user.userId, payload.id);
    if (!existing) return json({ error: "Attività non trovata." }, { status: 404 });
    const task: Task = { id: payload.id, title: payload.title.trim().slice(0, 180), description: typeof payload.description === "string" ? payload.description.trim().slice(0, 1200) : "", project: typeof payload.project === "string" && payload.project.trim() ? payload.project.trim().slice(0, 80) : "Personale", category: typeof payload.category === "string" ? payload.category.trim().slice(0, 80) : "", status: payload.status === "In corso" || payload.status === "Completato" ? payload.status : "Da iniziare", priority: payload.priority === "Alta" || payload.priority === "Bassa" || payload.priority === "Di routine" ? payload.priority : "Media", dueDate: typeof payload.dueDate === "string" && payload.dueDate ? payload.dueDate : null, sourceDate: existing.sourceDate, createdAt: existing.createdAt, pinned: Boolean(payload.pinned), archived: Boolean(payload.archived), completedOn: payload.priority === "Di routine" && payload.status === "Completato" ? todayInRome() : null, isImported: existing.isImported, projectId: typeof payload.projectId === "string" ? payload.projectId : null };
    await save(user.userId, task); return json({ task });
  } catch (error) { console.error("TodlyCodex task update failed", error); return json({ error: "Non riesco a salvare la modifica. Riprova." }, { status: 503 }); }
}
export async function DELETE(request: Request) {
  const user = await getAppUser(); if (!user) return json({ error: "Accedi per continuare." }, { status: 401 });
  try { const { id } = await request.json() as { id?: string }; if (typeof id !== "string" || !id) return json({ error: "Attività non valida." }, { status: 400 }); if (!await readTask(user.userId, id)) return json({ error: "Attività non trovata." }, { status: 404 }); await save(user.userId, { id, title: "", description: "", project: "", category: "", status: "Da iniziare", priority: "Media", dueDate: null, deleted: true }); return json({ ok: true }); }
  catch (error) { console.error("TodlyCodex task delete failed", error); return json({ error: "Non riesco a eliminare l’attività. Riprova." }, { status: 503 }); }
}
