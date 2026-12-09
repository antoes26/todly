import { getAppUser } from "./auth-context";
import { database, readState, save, todayInRome } from "./task-store";

const clientId = "todly-chatgpt";
const scope = "todly.tasks";
const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
const json = (body: unknown, status = 200, headers: Record<string,string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
const hash = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
};
const secret = () => crypto.randomUUID() + crypto.randomUUID();
const field = (maxLength: number) => ({ type: "string", minLength: 1, maxLength });
const schema = (properties: Record<string,unknown>, required: string[]) =>
  ({ type: "object", properties, required, additionalProperties: false });
const priorities = ["Alta","Media","Bassa","Di routine"];
const statuses = ["Da iniziare","In corso","Completato"];
const tools = [
  { name:"find_tasks", description:"Trova attività per parole del titolo o della descrizione, anche in una specifica area. Restituisce gli ID. Chiedi quale attività usare se ci sono più corrispondenze.", inputSchema:schema({query:field(180),area:field(80)},["query"]), annotations:{readOnlyHint:true} },
  { name:"update_task", description:"Modifica solo i campi indicati di un’attività individuata tramite ID.", inputSchema:schema({id:field(200),title:field(180),description:{...field(1200),minLength:0},priority:{...field(20),enum:priorities},status:{...field(20),enum:statuses}},["id"]), annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false} },
  { name:"delete_task", description:"Elimina da Todly la singola attività indicata dal suo ID.", inputSchema:schema({id:field(200)},["id"]), annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:false} },
  { name: "find_areas", description: "Cerca per nome le aree di lavoro attive di Todly.", inputSchema: schema({ query: field(80) }, ["query"]), annotations: {readOnlyHint:true} },
  { name: "create_task", description: "Crea una attività in un’area esistente con titolo e descrizione separati.", inputSchema: schema({area:field(80),title:field(180),description:field(1200)}, ["area","title","description"]), annotations:{readOnlyHint:false, destructiveHint:false, openWorldHint:false} },
];

export function isPluginPath(path: string) {
  return ["/mcp","/.well-known/oauth-protected-resource/mcp","/.well-known/oauth-authorization-server","/plugin/authorize","/plugin/token","/plugin/register","/.well-known/oauth-protected-resource"].includes(path);
}

export async function pluginRequest(request: Request, origin: string): Promise<Response> {
  const url = new URL(request.url);
  const resource = origin + "/mcp";
  const metadata = origin + "/.well-known/oauth-protected-resource/mcp";
  if (url.origin !== origin) return json({error:"invalid_resource"},400);
  if (url.pathname.startsWith("/.well-known/oauth-protected-resource"))
    return json({resource,authorization_servers:[origin],scopes_supported:[scope]});
  if (url.pathname === "/.well-known/oauth-authorization-server")
    return json({issuer:origin,authorization_endpoint:origin+"/plugin/authorize",token_endpoint:origin+"/plugin/token",
      authorization_response_iss_parameter_supported:true,response_types_supported:["code"],grant_types_supported:["authorization_code"],
      registration_endpoint:origin+"/plugin/register",token_endpoint_auth_methods_supported:["none"],code_challenge_methods_supported:["S256"],scopes_supported:[scope]});
  if (url.pathname === "/plugin/register") {
    if (request.method !== "POST") return json({error:"invalid_request"},405);
    const registration = await request.json().catch(()=>null) as {redirect_uris?:unknown} | null;
    if (!Array.isArray(registration?.redirect_uris) || registration.redirect_uris.length !== 1 || registration.redirect_uris[0] !== redirect)
      return json({error:"invalid_redirect_uri"},400);
    return json({client_id:clientId,redirect_uris:[redirect],grant_types:["authorization_code"],response_types:["code"],token_endpoint_auth_method:"none"},201);
  }
  if (url.pathname === "/plugin/authorize") {
    const p = url.searchParams;
    if (p.get("client_id") !== clientId || p.get("redirect_uri") !== redirect || p.get("response_type") !== "code" ||
        p.get("code_challenge_method") !== "S256" || !/^[\w-]{43}$/.test(p.get("code_challenge") ?? "") ||
        (p.has("resource") && p.get("resource") !== resource) || (p.has("scope") && p.get("scope") !== scope))
      return json({error:"invalid_request"},400);
    const user = await getAppUser();
    const html = (body: string, extra: Record<string,string> = {}) => new Response('<!doctype html><html lang="it"><meta charset="utf-8"><title>Collega Todly</title><main>'+body+'</main></html>',{headers:{
      "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; form-action 'self' https://chatgpt.com; frame-ancestors 'none'; base-uri 'none'","Referrer-Policy":"same-origin", ...extra}});
    if (!user) return html('<p>Apri Todly in una nuova scheda e accedi. Poi torna qui e aggiorna la pagina.</p><a href="/" target="_blank" rel="noopener">Apri Todly</a>');
    // Bind consent to this browser and this exact OAuth request, including the PKCE challenge.
    const cookie = "__Host-todly-consent-v2-" + (await hash(url.search)).slice(0,22);
    const cookieOptions = "; Path=/; Secure; HttpOnly; SameSite=Strict";
    if (request.method === "GET") {
      const csrf = secret();
      return html(`<h1>Collega Todly a ChatGPT</h1><p>Autorizzi ChatGPT a cercare le tue aree e attività e a creare, modificare ed eliminare attività nel tuo account Todly.</p><form method="post"><input type="hidden" name="consent" value="${csrf}"><button>Autorizza</button></form>`,
        {"Set-Cookie": cookie + "=" + csrf + cookieOptions + "; Max-Age=600"});
    }
    const source = request.headers.get("origin");
    if (request.method !== "POST" || (source && source !== "null" && source !== origin) ||
        request.headers.get("sec-fetch-site") === "cross-site") return json({error:"access_denied"},403);
    const expected = (request.headers.get("cookie") ?? "").split(/;\s*/).find(entry => entry.startsWith(cookie+"="))?.slice(cookie.length+1);
    const submitted = (await request.formData().catch(()=>null))?.get("consent");
    if (!expected || !/^[a-f0-9-]{72}$/.test(expected) || submitted !== expected) return json({error:"access_denied"},403);
    const db = database();
    await db.prepare("CREATE TABLE IF NOT EXISTS plugin_grants (digest TEXT PRIMARY KEY, owner TEXT NOT NULL, challenge TEXT, expires INTEGER NOT NULL)").run();
    const code = "v2."+secret();
    await db.batch([db.prepare("DELETE FROM plugin_grants WHERE expires <= ?").bind(Date.now()),
      db.prepare("INSERT INTO plugin_grants VALUES(?,?,?,?)").bind(await hash(code), user.userId,p.get("code_challenge"),Date.now()+300000)]);
    const callback = new URL(redirect);
    callback.searchParams.set("code",code);
    callback.searchParams.set("iss",origin);
    if (p.has("state")) callback.searchParams.set("state",p.get("state")!);
    return new Response(null,{status:303,headers:{Location:callback.href,"Set-Cookie":cookie+"="+cookieOptions+"; Max-Age=0","Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
  }
  if (url.pathname === "/plugin/token") {
    if (request.method !== "POST") return json({error:"invalid_request"},405);
    const p = new URLSearchParams(await request.text());
    if (p.get("grant_type") !== "authorization_code" || p.get("client_id") !== clientId || p.get("redirect_uri") !== redirect ||
        (p.has("resource") && p.get("resource") !== resource) || !/^[\w.~-]{43,128}$/.test(p.get("code_verifier") ?? "")) return json({error:"invalid_grant"},400);
    const token = (p.get("code")?.startsWith("v2.") ? "v2." : "") + secret();
    const result = await database().prepare("UPDATE plugin_grants SET digest=?,challenge=NULL,expires=? WHERE digest=? AND challenge=? AND expires>? RETURNING owner")
      .bind(await hash(token),Date.now()+86400000,await hash(p.get("code")??""),await hash(p.get("code_verifier")!),Date.now()).first();
    return result ? json({access_token:token,token_type:"Bearer",scope,expires_in:86400}) : json({error:"invalid_grant"},400);
  }
  if (request.method !== "POST") return new Response(null,{status:405,headers:{Allow:"POST"}});
  if (request.headers.has("origin") && request.headers.get("origin") !== origin) return json({error:"Invalid origin"},403);
  const m = await request.json().catch(()=>null) as {jsonrpc?:string; id?:string|number; method?:string; params?:{protocolVersion?:string;name?:string;arguments?:Record<string,unknown>}} | null;
  const id = m?.id ?? null;
  const error = (code:number,message:string) => json({jsonrpc:"2.0",id,error:{code,message}});
  const ok = (result:unknown) => json({jsonrpc:"2.0",id,result});
  if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") return error(-32600,"Invalid request");
  if (m.id === undefined && m.method.startsWith("notifications/")) return new Response(null,{status:202});
  if (m.method === "initialize") {
    const versions = ["2025-11-25","2025-06-18","2025-03-26"];
    return ok({protocolVersion:versions.find(v=>v===m.params?.protocolVersion)??versions[0],capabilities:{tools:{}},serverInfo:{name:"Todly",version:"1.0.0"}});
  }
  if (m.method === "ping") return ok({});
  if (m.method === "tools/list") return ok({tools:tools.map(t=>({...t,securitySchemes:[{type:"oauth2",scopes:[scope]}]}))});
  if (m.method !== "tools/call") return error(-32601,"Method not found");
  const bearer = /^Bearer ((?:v2\.)?[a-f0-9-]{72})$/i.exec(request.headers.get("authorization")??"");
  const owner = bearer && await database().prepare("SELECT owner FROM plugin_grants WHERE digest=? AND challenge IS NULL AND expires>?").bind(await hash(bearer[1]),Date.now()).first<{owner:string}>();
  const extended = ["find_tasks","update_task","delete_task"].includes(m.params?.name ?? "");
  if (!owner || (extended && !bearer?.[1].startsWith("v2."))) return json({error:"invalid_token"},401,{"WWW-Authenticate":'Bearer resource_metadata="'+metadata+'", scope="'+scope+'"'});
  const args = m.params?.arguments ?? {};
  const name = m.params?.name;
  const definition = tools.find(t=>t.name===name);
  if (!definition || !args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some(k=>!Object.hasOwn(definition.inputSchema.properties,k))) return error(-32602,"Invalid tool or arguments");
  for (const key of new Set([...definition.inputSchema.required,...Object.keys(args)])) {
    const value = args[key];
    const spec = definition.inputSchema.properties[key] as ReturnType<typeof field> & {enum?:string[]};
    if (typeof value !== "string" || value.trim().length<spec.minLength || value.length>spec.maxLength || (spec.enum && !spec.enum.includes(value))) return error(-32602,"Invalid "+key);
  }
  const state = await readState(owner.owner);
  const areas = [...new Set([...Object.keys(state.settings),...state.tasks.map(t=>t.project)])].filter(a=>!state.settings[a]?.deleted && !state.settings[a]?.archived);
  const content = (value:unknown,isError=false) => ok({isError,content:[{type:"text",text:JSON.stringify(value)}]});
  if (name==="find_areas") return content(areas.filter(a=>a.toLocaleLowerCase("it").includes(String(args.query).trim().toLocaleLowerCase("it"))));
  if (name === "find_tasks") {
    const words = String(args.query).trim().toLocaleLowerCase("it").split(/\s+/);
    const matches = state.tasks.filter(task => {
      const text = [task.title,task.description].join(" ").toLocaleLowerCase("it");
      return (!args.area || task.project === args.area) && words.every(word => text.includes(word));
    });
    return content({total:matches.length,tasks:matches.slice(0,50)});
  }
  if (name === "update_task" || name === "delete_task") {
    const task = state.tasks.find(item => item.id === args.id);
    if (!task) return content("Attività non trovata.",true);
    const patch:Record<string,string|boolean|null> = {};
    if (name === "delete_task") patch.deleted = true;
    else {
      for (const key of ["title","description","priority","status"]) {
        if (typeof args[key] === "string") patch[key] = args[key].trim();
      }
      if (!Object.keys(patch).length) return error(-32602,"Indica almeno un campo da modificare.");
      if (patch.status === "Completato") patch.completedOn = todayInRome();
      if (patch.status && patch.status !== "Completato") patch.completedOn = null;
    }
    const result = await database().prepare(`UPDATE task_records SET payload=json_patch(payload,?), updated_at=?
      WHERE user_id=? AND json_valid(payload) AND json_extract(payload,'$.id')=?
        AND json_extract(payload,'$.kind') IS NULL AND COALESCE(json_extract(payload,'$.deleted'),0)=0`)
      .bind(JSON.stringify(patch),new Date().toISOString(),owner.owner,task.id).run();
    if (!result.meta.changes) return content("Attività non trovata.",true);
    return content({id:task.id,...patch});
  }
  const area = String(args.area).trim();
  if (!areas.includes(area)) return content("Area non trovata. Cerca il nome esatto.",true);
  const task = {id:crypto.randomUUID(),project:area,title:String(args.title).trim(),description:String(args.description).trim(),
    category:"",priority:"Media" as const,status:"Da iniziare" as const,dueDate:null,projectId:null,isImported:false,createdAt:new Date().toISOString()};
  await save(owner.owner,task);
  return content(task);
}
