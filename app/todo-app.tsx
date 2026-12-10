"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAreaDrag, type AreaDragSource, type AreaDropTarget } from "./use-area-drag";
import { exportTasksXlsx } from "./export-xlsx";
import { useSwipeMenu } from "./use-swipe-menu";
import { usePullRefresh } from "./use-pull-refresh";
import { CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, ChevronUp, Clock3, Download, Folder, FolderOpen, LayoutDashboard, ListTodo, LogOut, Menu, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Pin, PinOff, Archive, ArchiveRestore, Trash2, Repeat2, ArrowRightLeft, Pencil, Plus, Search, SlidersHorizontal, Sparkles, X } from "lucide-react";

type TodlyProject = {id:string;name:string;description:string;createdAt:string;areaNames?:string[];pinned?:boolean;archived?:boolean};
type Task = { projectId?:string|null; id:string; title:string; description:string; project:string; category:string; status:"Da iniziare"|"In corso"|"Completato"; priority:"Alta"|"Media"|"Bassa"|"Di routine"; dueDate:string|null; sourceDate?:string|null; createdAt?:string; isImported?:boolean; pinned?:boolean; archived?:boolean; completedOn?:string|null };
type AreaSettings = Record<string, { pinned?:boolean; archived?:boolean; deleted?:boolean; color?:string }>;
type View = "overview"|"tasks"|"project";
const statuses = ["Tutte", "Da iniziare", "In corso", "Completato"] as const;
const priorities = ["Tutte", "Alta", "Media", "Bassa", "Di routine"] as const;
const creationLabel = (value?:string|null) => { if(!value)return "—"; const date=new Date(value);return Number.isNaN(date.getTime())?"—":new Intl.DateTimeFormat("it-IT",{day:"numeric",month:"short",timeZone:"Europe/Rome"}).format(date).replace(/\.$/,"").replace(/ (\p{L}+)$/u,(_,month:string)=>` ${month.slice(0,3).toLowerCase()}.`); };
const italianDate = (value?:string|null) => value ? new Intl.DateTimeFormat("it-IT", { day:"numeric", month:"short" }).format(new Date(`${value}T12:00:00`)) : "";

const todayInRome=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const taskOrder=(a:Task,b:Task)=>Number(a.status==="Completato")-Number(b.status==="Completato")||Number(b.priority==="Di routine")-Number(a.priority==="Di routine")||Number(!!b.pinned)-Number(!!a.pinned)||new Date(b.createdAt??b.sourceDate??0).getTime()-new Date(a.createdAt??a.sourceDate??0).getTime();
type SortKey="date"|"priority"|"status";
type TaskSort={key:SortKey;dir:1|2}|null;
const priorityRank:Record<string,number>={Alta:0,Media:1,Bassa:2,"Di routine":3};
const statusRank:Record<string,number>={"Da iniziare":0,"In corso":1,Completato:2};
const createdTime=(t:Task)=>new Date(t.createdAt??t.sourceDate??0).getTime();
/** Table order. Routine tasks always stay on top and completed ones at the bottom, whatever column is sorted.
 * Default: priority (Alta, Media, Bassa), then newest first. Column sort: first click / second click on Data, Priorità or Stato. */
const makeTaskSort=(sort:TaskSort)=>(a:Task,b:Task)=>{
  const ar=a.priority==="Di routine",br=b.priority==="Di routine";if(ar!==br)return ar?-1:1;
  const ad=a.status==="Completato",bd=b.status==="Completato";if(ad!==bd)return ad?1:-1;
  if(ar||ad)return taskOrder(a,b);
  if(!!a.pinned!==!!b.pinned)return a.pinned?-1:1;
  const byDate=createdTime(b)-createdTime(a),byPriority=priorityRank[a.priority]-priorityRank[b.priority];
  if(!sort)return byPriority||byDate;
  const sign=sort.dir===1?1:-1;
  if(sort.key==="date")return sign*byDate||byPriority;
  if(sort.key==="priority")return sign*byPriority||byDate;
  return sign*(statusRank[a.status]-statusRank[b.status])||byPriority||byDate;
};
const nextSort=(sort:TaskSort,key:SortKey):TaskSort=>sort?.key!==key?{key,dir:1}:sort.dir===1?{key,dir:2}:null;
const sortLabels:Record<SortKey,[string,string,string]>={date:["Data","dalla più recente","dalla meno recente"],priority:["Priorità","da Alta a Bassa","da Bassa ad Alta"],status:["Stato","da Da iniziare a In corso","da In corso a Da iniziare"]};
function SortHeader({sort,onSort}:{sort:TaskSort;onSort:(key:SortKey)=>void}){return <div className="column-labels">{(["date","priority","status"] as SortKey[]).map(key=>{const active=sort?.key===key?sort.dir:0;const [label,first,second]=sortLabels[key];const hint=active===1?`Ordinato ${first}: clic per ordinare ${second}`:active===2?`Ordinato ${second}: clic per tornare all’ordine predefinito`:`Ordina per ${label.toLowerCase()} ${first}`;return <button type="button" key={key} className={`column-sort ${active?"active":""}`} onClick={()=>onSort(key)} title={hint} aria-label={hint}><span>{label}</span><span className="sort-arrows" aria-hidden="true"><ChevronUp size={10} className={active===2?"on":""}/><ChevronDown size={10} className={active===1?"on":""}/></span></button>})}</div>}
export function Dashboard({displayName,initialTasks,initialAreaSettings,initialProjects,initialAreaOrder}:{displayName:string;initialTasks?:Task[];initialAreaSettings?:AreaSettings;initialProjects?:TodlyProject[];initialAreaOrder?:string[]}) {
  const [tasks,setTasks] = useState<Task[]>(initialTasks??[]), [loading,setLoading]=useState(!initialTasks), [view,setView]=useState<View>("overview");
  const [project,setProject]=useState("Tutte le aree"), [status,setStatus]=useState<(typeof statuses)[number]>("Tutte"), [query,setQuery]=useState(""), [priorityFilter,setPriorityFilter]=useState<(typeof priorities)[number]>("Tutte"),[taskSort,setTaskSort]=useState<TaskSort>(null),[selectedAggregateAreas,setSelectedAggregateAreas]=useState<string[]>([]);
  const [modal,setModal]=useState(false), [editing,setEditing]=useState<Task|null>(null), [mobileMenu,setMobileMenu]=useState(false), [sidebarCollapsed,setSidebarCollapsed]=useState(false);
  const [areaSettings,setAreaSettings]=useState<AreaSettings>(initialAreaSettings??{}), [showArchived,setShowArchived]=useState(false), [areaMenu,setAreaMenu]=useState<{name:string;x:number;y:number}|null>(null), [areaBusy,setAreaBusy]=useState(false);
  const [taskMenu,setTaskMenu]=useState<{task:Task;x:number;y:number;anchorTop?:number}|null>(null),[archivedTasks,setArchivedTasks]=useState(false);
  const [areaModal,setAreaModal]=useState(false);
  const [areaModalParent,setAreaModalParent]=useState<string|null>(null);
  const [areaOrder,setAreaOrder]=useState<string[]>(initialAreaOrder??[]);
  const [projectModal,setProjectModal]=useState(false);
  const [todlyProjectMenu,setTodlyProjectMenu]=useState<{id:string;x:number;y:number}|null>(null),[showArchivedTodlyProjects,setShowArchivedTodlyProjects]=useState(false),[projectActionBusy,setProjectActionBusy]=useState(false);
  const [todlyProjects,setTodlyProjects]=useState<TodlyProject[]>(initialProjects??[]),[selectedProject,setSelectedProject]=useState<string|null>(null),[expandedFolderProjectId,setExpandedFolderProjectId]=useState<string|null>(null),[creatingProject,setCreatingProject]=useState(false);
  const [error,setError]=useState(""), [saving,setSaving]=useState(false);
  const queue=useRef(new Map<string,Promise<void>>());
  const sidebarRef=useRef<HTMLElement|null>(null), mainRef=useRef<HTMLElement|null>(null);
  const taskWrites=useRef({version:0,pending:0});
  function writeTasks(options:RequestInit){
    const state=taskWrites.current;
    state.version++; state.pending++;
    return fetch("/api/tasks",options).finally(()=>{state.pending--});
  }
  const swipeBlocked=modal||areaModal||projectModal||Boolean(areaMenu||taskMenu||todlyProjectMenu);
  const pullIndicator=usePullRefresh(sidebarRef,mainRef,mobileMenu,swipeBlocked||loading,refreshTasks);
  useSwipeMenu(sidebarRef,mobileMenu,setMobileMenu,modal||areaModal||projectModal||Boolean(areaMenu||taskMenu||todlyProjectMenu));
  async function signOut(){
    if(saving)return;
    setSaving(true);setError("");
    try{const response=await fetch("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"signout"})});if(!response.ok)throw new Error("Uscita non riuscita. Riprova.");window.location.assign("/")}catch(e){setError(e instanceof Error?e.message:"Connessione non disponibile.");setSaving(false)}
  }
  async function load(silent=false){if(!silent){setLoading(true);setError("")}try{const r=await fetch("/api/tasks",{cache:"no-store"});const d=await r.json() as {error?:string;tasks?:Task[];areaSettings?:AreaSettings;projects?:TodlyProject[];areaOrder?:string[]};if(!r.ok)throw new Error(d.error||"Caricamento non riuscito");setTasks(d.tasks??[]);setAreaSettings(d.areaSettings??{});setTodlyProjects(d.projects??[]);setAreaOrder(d.areaOrder??[])}catch(e){setError(e instanceof Error?e.message:"Errore di caricamento")}finally{if(!silent)setLoading(false)}}
  const refreshInFlight=useRef<Promise<boolean>|null>(null);
  async function refreshTasks():Promise<boolean>{
    if(refreshInFlight.current)return refreshInFlight.current;
    const state=taskWrites.current;
    if(state.pending||queue.current.size)return false;
    const version=state.version;
    const run=(async()=>{
      try{
        const r=await fetch("/api/tasks",{cache:"no-store"});
        if(!r.ok)return false;
        const d=await r.json() as {tasks?:Task[];areaSettings?:AreaSettings;projects?:TodlyProject[];areaOrder?:string[]};
        if(!Array.isArray(d.tasks)||state.version!==version||state.pending||queue.current.size)return false;
        setTasks(d.tasks);setAreaSettings(d.areaSettings??{});setTodlyProjects(d.projects??[]);setAreaOrder(d.areaOrder??[]);
        return true;
      }catch{return false}
    })();
    refreshInFlight.current=run;
    try{return await run}finally{refreshInFlight.current=null}
  }
  useEffect(()=>{if(!initialTasks)void load()},[]);
  useEffect(()=>{
    const onVisible=()=>{if(document.visibilityState==="visible")void refreshTasks()};
    document.addEventListener("visibilitychange",onVisible);
    return()=>document.removeEventListener("visibilitychange",onVisible);
  },[]);
  useEffect(()=>{
    if(!modal&&!mobileMenu&&!areaModal)return;
    const previous=document.body.style.overflow;
    document.body.style.overflow="hidden";
    const close=(event:KeyboardEvent)=>{if(event.key==="Escape"){setMobileMenu(false);if(!saving){setModal(false);setEditing(null)}if(!areaBusy)setAreaModal(false)}};
    window.addEventListener("keydown",close);
    return()=>{document.body.style.overflow=previous;window.removeEventListener("keydown",close)};
  },[modal,mobileMenu,saving,areaModal,areaBusy]);
  const allProjects=useMemo(()=>[...new Set([...tasks.map(t=>t.project),...Object.keys(areaSettings)])].filter(p=>!areaSettings[p]?.deleted).sort((a,b)=>a.localeCompare(b,"it")),[tasks,areaSettings]);
  const projects=useMemo(()=>{const rank=(n:string)=>{const i=areaOrder.indexOf(n);return i<0?Number.MAX_SAFE_INTEGER:i};return allProjects.filter(p=>!areaSettings[p]?.archived).sort((a,b)=>Number(!!areaSettings[b]?.pinned)-Number(!!areaSettings[a]?.pinned)||rank(a)-rank(b)||a.localeCompare(b,"it"))},[allProjects,areaSettings,areaOrder]);
  const archivedProjects=allProjects.filter(p=>areaSettings[p]?.archived);
  const unassignedAreas=projects.filter(area=>!todlyProjects.some(p=>(p.areaNames??[]).includes(area)));
  const activeTasks=tasks.filter(t=>!t.archived&&!areaSettings[t.project]?.archived);
  useEffect(()=>{const close=(e:KeyboardEvent)=>{if(e.key==="Escape"){setAreaMenu(null);setTaskMenu(null);setTodlyProjectMenu(null)}};window.addEventListener("keydown",close);return()=>window.removeEventListener("keydown",close)},[]);
  const open=activeTasks.filter(t=>t.status!=="Completato"), done=activeTasks.filter(t=>t.status==="Completato");

  useEffect(()=>{const refresh=()=>setTasks(items=>{let changed=false;const next=items.map(t=>{if(t.priority==="Di routine"&&t.status==="Completato"&&t.completedOn!==todayInRome()){changed=true;return {...t,status:"Da iniziare" as const,completedOn:null}}return t});return changed?next:items});const timer=window.setInterval(refresh,30000);window.addEventListener("focus",refresh);return()=>{window.clearInterval(timer);window.removeEventListener("focus",refresh)}},[]);
  function showTaskMenu(task:Task,button:HTMLButtonElement){const rect=button.getBoundingClientRect();setAreaMenu(null);setTaskMenu({task,x:Math.max(12,Math.min(rect.right-230,window.innerWidth-242)),y:rect.bottom+5,anchorTop:rect.top})}
  // Keep the whole task menu on screen: open it above the button when there is no room below.
  const taskMenuRef=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{const el=taskMenuRef.current;if(!el||!taskMenu)return;const h=el.offsetHeight,room=window.innerHeight-12;const y=taskMenu.y+h<=room?taskMenu.y:Math.max(12,Math.min((taskMenu.anchorTop??taskMenu.y)-h-5,room-h));if(Math.abs(y-el.offsetTop)>1)el.style.top=`${y}px`},[taskMenu]);
  function taskAction(task:Task,changes:Partial<Task>){setTaskMenu(null);patchTask({...task,...changes})}
  /* Updates are shown immediately and sent in the background, one request at a time per item so they reach the server in order. If one fails, the list is reloaded from the server. */
  function enqueue<T>(key:string,send:()=>Promise<T>,onOk:(value:T,isLast:boolean)=>void,onFail:(message:string)=>void){
    const previous=queue.current.get(key)??Promise.resolve();
    const run:Promise<void>=previous.then(send).then(value=>onOk(value,queue.current.get(key)===run),failure=>onFail(failure instanceof Error?failure.message:"Connessione non disponibile. Riprova.")).finally(()=>{if(queue.current.get(key)===run)queue.current.delete(key)});
    queue.current.set(key,run);
  }
  function sendTask(next:Task,method:"PATCH"|"POST"){
    enqueue(next.id,async()=>{const r=await writeTasks({method,headers:{"content-type":"application/json"},body:JSON.stringify(next)});const d=await r.json() as {error?:string;task?:Task};if(!r.ok||!d.task)throw new Error(d.error||"Salvataggio non riuscito");return d.task},(saved,last)=>{if(last)setTasks(p=>p.map(t=>t.id===saved.id?saved:t))},message=>{setError(message);void load(true)});
  }
  function patchTask(change:Task){const next:Task={...change,completedOn:change.priority==="Di routine"&&change.status==="Completato"?todayInRome():null};setError("");setTasks(p=>p.map(t=>t.id===next.id?next:t));sendTask(next,"PATCH")}
  function createTask(input:Partial<Task>){
    if(typeof crypto==="undefined"||typeof crypto.randomUUID!=="function"){void persist("POST",input);return}
    const task:Task={projectId:selectedProject&&view==="project"?selectedProject:input.projectId??null,id:crypto.randomUUID(),title:(input.title??"").trim().slice(0,180),description:(input.description??"").trim().slice(0,1200),project:(input.project??"").trim().slice(0,80)||"Personale",category:(input.category??"").trim().slice(0,80),status:"Da iniziare",priority:input.priority??"Media",dueDate:input.dueDate||null,createdAt:new Date().toISOString(),isImported:false};
    setError("");setTasks(p=>[task,...p]);sendTask(task,"POST");
  }
  function removeTask(id:string){
    setError("");setTasks(p=>p.filter(t=>t.id!==id));
    enqueue(id,async()=>{const r=await writeTasks({method:"DELETE",headers:{"content-type":"application/json"},body:JSON.stringify({id})});if(!r.ok){const d=await r.json().catch(()=>({})) as {error?:string};throw new Error(d.error||"Eliminazione non riuscita")}},()=>{},message=>{setError(message);void load(true)});
  }
  async function persist(method:"POST"|"PATCH"|"DELETE",task:Partial<Task>){setSaving(true);setError("");try{const r=await writeTasks({method,headers:{"content-type":"application/json"},body:JSON.stringify(task)});const d=await r.json() as {error?:string;task?:Task};if(!r.ok)throw new Error(d.error||"Salvataggio non riuscito");if(method!=="DELETE"&&!d.task)throw new Error("Risposta di salvataggio non valida");if(method==="DELETE")setTasks(p=>p.filter(t=>t.id!==task.id));else if(method==="POST")setTasks(p=>[d.task as Task,...p]);else setTasks(p=>p.map(t=>t.id===(d.task as Task).id?(d.task as Task):t));setModal(false);setEditing(null)}catch(e){setError(e instanceof Error?e.message:"Errore di salvataggio")}finally{setSaving(false)}}
  function openEditor(task?:Task){setEditing(task??null);setModal(true)}
  const currentTodlyProject=todlyProjects.find(p=>p.id===selectedProject);
  const heading=view==="overview"?"Panoramica":view==="project"?(currentTodlyProject?.name??"Progetti"):project==="Tutte le aree"?"Tutte le attività":project;
  const parentTodlyProject=view==="tasks"&&project!=="Tutte le aree"?todlyProjects.find(p=>(p.areaNames??[]).includes(project)):undefined;
  const projectAreas=currentTodlyProject?.areaNames??[];
  const projectTasks=tasks.filter(t=>!t.archived&&(projectAreas.includes(t.project)||t.projectId===selectedProject));
  const aggregateAreas=view==="project"?[...new Set([...projectAreas,...projectTasks.map(t=>t.project)])]:view==="tasks"&&project==="Tutte le aree"?projects:[];
  const aggregateKey=view==="project"?`project:${selectedProject}`:view==="tasks"&&project==="Tutte le aree"?"all":view==="overview"?"overview":"none";
  const [areaSelectionKey,setAreaSelectionKey]=useState(aggregateKey);
  const effectiveAggregateSelection=areaSelectionKey===aggregateKey?selectedAggregateAreas:[];
  const filterScope=view==="project"?`project:${selectedProject}`:view==="tasks"?`area:${project}`:"overview";
  useEffect(()=>{setQuery("");setPriorityFilter("Tutte");setStatus("Tutte");setTaskSort(null);setSelectedAggregateAreas([]);setArchivedTasks(false)},[filterScope]);
  const sortAggregate=makeTaskSort(taskSort);
  const sortBy=(key:SortKey)=>setTaskSort(sort=>nextSort(sort,key));
  // Every page load starts with clean filters and the default order: the browser must not bring back old choices.
  useEffect(()=>{const reset=()=>{setQuery("");setPriorityFilter("Tutte");setStatus("Tutte");setTaskSort(null);setSelectedAggregateAreas([]);setArchivedTasks(false)};reset();const onShow=(e:PageTransitionEvent)=>{if(e.persisted)reset()};window.addEventListener("pageshow",onShow);return()=>window.removeEventListener("pageshow",onShow)},[]);
  const displayedProjectTasks=projectTasks.filter(t=>(effectiveAggregateSelection.length===0||effectiveAggregateSelection.includes(t.project))&&(t.priority==="Di routine"||t.status==="Completato"||((priorityFilter==="Tutte"||t.priority===priorityFilter)&&(status==="Tutte"||t.status===status)&&(!query||`${t.title} ${t.description} ${t.project} ${t.category}`.toLowerCase().includes(query.toLowerCase()))))).sort(sortAggregate);
  const updateAggregateAreas=(next:string[])=>{setAreaSelectionKey(aggregateKey);setSelectedAggregateAreas(next)};
  const areaFilter=aggregateAreas.length>0?<AggregateAreaFilter key={aggregateKey} areas={aggregateAreas} selected={effectiveAggregateSelection} onChange={updateAggregateAreas}/>:null;
  const filtered=useMemo(()=>tasks.filter(t=>Boolean(t.archived)===archivedTasks&&(project!=="Tutte le aree"||!areaSettings[t.project]?.archived)&&(project==="Tutte le aree"||t.project===project)&&(project!=="Tutte le aree"||effectiveAggregateSelection.length===0||effectiveAggregateSelection.includes(t.project))&&(t.priority==="Di routine"||t.status==="Completato"||((priorityFilter==="Tutte"||t.priority===priorityFilter)&&(status==="Tutte"||t.status===status)&&(!query||`${t.title} ${t.description} ${t.project} ${t.category}`.toLowerCase().includes(query.toLowerCase()))))).sort(makeTaskSort(taskSort)),[tasks,project,status,priorityFilter,query,taskSort,areaSettings,archivedTasks,effectiveAggregateSelection]);

  async function changeProjectArea(area:string,action:"addAreaToTodlyProject"|"removeAreaFromTodlyProject",targetId?:string){
    const id=targetId??selectedProject;if(!id)return;
    setError("");
    try{const r=await writeTasks({method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,id,from:area})});const d=await r.json() as {error?:string;project?:TodlyProject};if(!r.ok||!d.project)throw Error(d.error||"Operazione non riuscita");setTodlyProjects(items=>items.map(p=>p.id===d.project!.id?d.project!:{...p,areaNames:(p.areaNames??[]).filter(n=>n!==area)}))}catch(e){setError(e instanceof Error?e.message:"Operazione non riuscita")}
  }
  async function postAreaMove(body:object){const r=await writeTasks({method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});const d=await r.json() as {error?:string};if(!r.ok)throw Error(d.error||"Spostamento non riuscito")}
  // Drag and drop of work areas: reorder the list, or move an area into (or out of) a project at a given position.
  function dropArea({area}:AreaDragSource,target:AreaDropTarget){
    const owner=todlyProjects.find(p=>(p.areaNames??[]).includes(area));
    const fail=(e:unknown)=>{setError(e instanceof Error?e.message:"Spostamento non riuscito");void load(true)};
    setError("");
    if(target.kind==="project"||target.kind==="child"){
      const proj=todlyProjects.find(p=>p.id===target.id);if(!proj)return;
      if(target.kind==="project"&&owner?.id===proj.id)return;
      const list=(proj.areaNames??[]).filter(n=>n!==area);
      const index=target.kind==="child"?Math.max(0,list.indexOf(target.name))+(target.pos==="after"?1:0):list.length;
      const next=[...list.slice(0,index),area,...list.slice(index)];
      setTodlyProjects(items=>items.map(p=>p.id===proj.id?{...p,areaNames:next}:{...p,areaNames:(p.areaNames??[]).filter(n=>n!==area)}));
      void postAreaMove({action:"addAreaToTodlyProject",id:proj.id,from:area,index}).catch(fail);
      return;
    }
    const list=unassignedAreas.filter(n=>n!==area);
    const index=target.kind==="area"?Math.max(0,list.indexOf(target.name))+(target.pos==="after"?1:0):list.length;
    const visible=[...list.slice(0,index),area,...list.slice(index)];
    if(!owner&&visible.every((n,i)=>n===unassignedAreas[i]))return;
    const nextOrder=[...visible,...areaOrder.filter(n=>!visible.includes(n))];
    if(owner)setTodlyProjects(items=>items.map(p=>p.id===owner.id?{...p,areaNames:(p.areaNames??[]).filter(n=>n!==area)}:p));
    setAreaOrder(nextOrder);
    void (async()=>{try{if(owner)await postAreaMove({action:"removeAreaFromTodlyProject",id:owner.id,from:area});await postAreaMove({action:"reorderAreas",order:nextOrder})}catch(e){fail(e)}})();
  }
  const {drag:areaDrag,target:areaDropTarget,start:startAreaDrag}=useAreaDrag(dropArea);
  const dropClass=(kind:"area"|"child",name:string,id?:string)=>{const t=areaDropTarget;return t&&t.kind===kind&&t.name===name&&(kind==="area"||(t.kind==="child"&&t.id===id))?`drop-${(t as {pos:string}).pos}`:""};
  async function createTodlyProject(name:string){if(!name.trim())return;setCreatingProject(true);setError("");try{const r=await writeTasks({method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"createTodlyProject",name})});const d=await r.json() as {error?:string;project?:TodlyProject};if(!r.ok||!d.project)throw Error(d.error||"Creazione non riuscita");setTodlyProjects(p=>[...p,d.project!]);setSelectedProject(d.project.id);setView("project");setMobileMenu(false);setProjectModal(false)}catch(e){setError(e instanceof Error?e.message:"Errore di creazione")}finally{setCreatingProject(false)}}
  async function todlyProjectAction(action:"renameTodlyProject"|"pinTodlyProject"|"archiveTodlyProject"|"deleteTodlyProject",id:string,value?:boolean){
    setTodlyProjectMenu(null);
    const item=todlyProjects.find(p=>p.id===id);if(!item)return;
    const name=action==="renameTodlyProject"?window.prompt("Rinomina progetto",item.name)?.trim():undefined;
    if(action==="renameTodlyProject"&&(!name||name===item.name))return;
    if(action==="deleteTodlyProject"&&!window.confirm(`Eliminare il progetto “${item.name}”? Le aree di lavoro e tutte le loro attività saranno conservate.`))return;
    setProjectActionBusy(true);setError("");
    try{
      const r=await writeTasks({method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,id,name,value})});
      const d=await r.json() as {error?:string;project?:TodlyProject};
      if(!r.ok)throw Error(d.error||"Operazione non riuscita");
      if(action==="deleteTodlyProject"){setTodlyProjects(items=>items.filter(p=>p.id!==id));if(selectedProject===id){setSelectedProject(null);setView("tasks");setProject("Tutte le aree")}}
      else if(d.project){setTodlyProjects(items=>items.map(p=>p.id===id?d.project!:p));if(action==="archiveTodlyProject"&&value&&selectedProject===id){setSelectedProject(null);setView("tasks");setProject("Tutte le aree")}}
    }catch(e){setError(e instanceof Error?e.message:"Operazione non riuscita")}finally{setProjectActionBusy(false)}
  }
  async function areaAction(action:string,name:string,value?:boolean){
    setAreaMenu(null);
    const to=action==="renameProject"?window.prompt("Rinomina area di lavoro",name)?.trim():undefined;
    if(action==="renameProject"&&(!to||to===name))return;
    if(action==="deleteProject"&&!window.confirm(`Eliminare l’area “${name}” e tutte le ${tasks.filter(t=>t.project===name).length} attività al suo interno? Per conservarle puoi archiviare l’area.`))return;
    if(action==="pinProject"||action==="archiveProject"){
      setError("");
      setAreaSettings(old=>({...old,[name]:{...old[name],...(action==="pinProject"?{pinned:value}:{archived:value,pinned:false})}}));
      if(action==="archiveProject"&&project===name){setProject("Tutte le aree");setView("tasks")}
      enqueue(`area:${name}`,async()=>{const r=await writeTasks({method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,from:name,value})});if(!r.ok){const d=await r.json().catch(()=>({})) as {error?:string};throw new Error(d.error||"Operazione non riuscita")}},()=>{},message=>{setError(message);void load(true)});
      return;
    }
    setAreaBusy(true);setError("");
    try{const r=await writeTasks({method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,from:name,to,value})});const d=await r.json() as {error?:string};if(!r.ok)throw new Error(d.error||"Operazione non riuscita");
      if(action==="renameProject"){setTasks(items=>items.map(t=>t.project===name?{...t,project:to!}:t));setTodlyProjects(items=>items.map(p=>({...p,areaNames:[...new Set((p.areaNames??[]).map(n=>n===name?to!:n))]})));setAreaSettings(old=>{const next={...old,[to!]:old[name]??{}};delete next[name];return next});if(project===name)setProject(to!)}
      else if(action==="deleteProject"){setAreaSettings(old=>({...old,[name]:{...old[name],deleted:true}}));setTodlyProjects(items=>items.map(p=>({...p,areaNames:(p.areaNames??[]).filter(n=>n!==name)})));setTasks(items=>items.filter(t=>t.project!==name));if(project===name){setProject("Tutte le aree");setView("tasks")}}
      else {setAreaSettings(old=>({...old,[name]:{...old[name],...(action==="pinProject"?{pinned:value}:{archived:value,pinned:false})}}));if(action==="archiveProject"&&project===name){setProject("Tutte le aree");setView("tasks")}}
    }catch(e){setError(e instanceof Error?e.message:"Operazione non riuscita")}finally{setAreaBusy(false)}
  }
  function areaRow(p:string){const pinned=!!areaSettings[p]?.pinned,archived=!!areaSettings[p]?.archived;const color=allProjects.indexOf(p)%5;return <div key={p} className={`project-entry ${project===p&&view==="tasks"?"active":""} ${areaMenu?.name===p?"menu-open":""} ${archived?"":dropClass("area",p)} ${areaDrag?.source.area===p?"is-dragged":""}`} {...(archived?{}:{"data-drop":"area","data-name":p,onPointerDown:startAreaDrag({area:p})})}>
    <button className="project-select" title={p} onClick={()=>{setProject(p);setView("tasks");setMobileMenu(false)}}><span className={`project-dot dot-${color}`} style={areaSettings[p]?.color?{backgroundColor:areaSettings[p].color}:undefined}/><span className="project-name">{p}</span><span className="project-number" aria-label="Attività da completare">{tasks.filter(t=>t.project===p&&!t.archived&&t.status!=="Completato").length}</span></button>
    <div className="project-actions" data-no-drag>{!archived&&<button className={`area-action ${pinned?"is-pinned":""}`} disabled={areaBusy} title={pinned?"Rimuovi dalle aree fissate":"Fissa area di lavoro"} aria-label={`${pinned?"Rimuovi dalle aree fissate":"Fissa area di lavoro"}: ${p}`} onClick={()=>void areaAction("pinProject",p,!pinned)}>{pinned?<PinOff size={14}/>:<Pin size={14}/>}</button>}<button className="area-action" title="Opzioni area di lavoro" aria-label={`Opzioni ${p}`} aria-haspopup="menu" aria-expanded={areaMenu?.name===p} onClick={e=>{const rect=e.currentTarget.getBoundingClientRect();setAreaMenu(areaMenu?.name===p?null:{name:p,x:Math.max(12,Math.min(rect.right-214,window.innerWidth-226)),y:Math.min(rect.bottom+6,window.innerHeight-250)})}}><MoreHorizontal size={17}/></button></div>
  </div>}
  const recent=useMemo(()=>{const ordered=tasks.filter(t=>!t.archived&&!areaSettings[t.project]?.archived&&(effectiveAggregateSelection.length===0||effectiveAggregateSelection.includes(t.project))).sort(sortAggregate);const routines=ordered.filter(t=>t.priority==="Di routine");const ordinary=ordered.filter(t=>t.priority!=="Di routine"&&t.status!=="Completato"&&(priorityFilter==="Tutte"||t.priority===priorityFilter)&&(status==="Tutte"||t.status===status)&&(!query||`${t.title} ${t.description} ${t.project} ${t.category}`.toLowerCase().includes(query.toLowerCase())));const completed=ordered.filter(t=>t.priority!=="Di routine"&&t.status==="Completato");return [...routines,...ordinary.slice(0,Math.max(0,6-routines.length)),...completed.slice(0,Math.max(0,6-routines.length-Math.min(ordinary.length,Math.max(0,6-routines.length))))]},[tasks,areaSettings,taskSort,priorityFilter,status,query,effectiveAggregateSelection]);
  const today=new Intl.DateTimeFormat("it-IT",{weekday:"long",day:"numeric",month:"long"}).format(new Date());
  return <main className={`app-shell ${sidebarCollapsed?"sidebar-collapsed":""}`}>
    <aside ref={sidebarRef} className={`sidebar ${mobileMenu?"mobile-open":""}`}>
      <div className="sidebar-brand"><button className="brand-home" onClick={()=>{setView("overview");setProject("Tutte le aree");setMobileMenu(false)}} aria-label="Todly, vai alla home"><span className="brand-mark"><span className="brand-check">✓</span></span><span className="brand-title">Todly</span></button><button className="collapse-toggle" onClick={()=>setSidebarCollapsed(v=>!v)} aria-label={sidebarCollapsed?"Espandi menu":"Comprimi menu"} title={sidebarCollapsed?"Espandi menu":"Comprimi menu"}>{sidebarCollapsed?<PanelLeftOpen size={17}/>:<PanelLeftClose size={17}/>}</button><button className="mobile-close" onClick={()=>setMobileMenu(false)} aria-label="Chiudi menu"><X size={18}/></button></div>
      <div className="side-label">SPAZIO PERSONALE</div>
      <nav className="side-nav">
        <button className={view==="overview"?"active":""} onClick={()=>{setView("overview");setProject("Tutte le aree");setMobileMenu(false)}}><LayoutDashboard size={18}/><span className="nav-text">Panoramica</span></button>
        <button className={view==="tasks"&&project==="Tutte le aree"?"active":""} onClick={()=>{setView("tasks");setProject("Tutte le aree");setMobileMenu(false)}}><ListTodo size={18}/><span className="nav-text">Tutte le attività</span><span className="nav-count">{open.length}</span></button>
      </nav>
      <div className="side-label projects-label">PROGETTI <button disabled={creatingProject} onClick={()=>setProjectModal(true)} aria-label="Aggiungi progetto"><Plus size={15}/></button></div>
      <nav className="project-nav" aria-label="Progetti">
        {todlyProjects.filter(p=>!p.archived).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||a.name.localeCompare(b.name,"it")).map(p=><div className="todly-project-group" key={p.id}><div className={`project-entry todly-project-entry ${view==="project"&&selectedProject===p.id?"active":""} ${areaDropTarget?.kind==="project"&&areaDropTarget.id===p.id?"drop-into":""}`} data-drop="project" data-id={p.id}><button type="button" data-no-drag className="todly-project-folder-toggle" aria-label={`${expandedFolderProjectId===p.id?"Chiudi":"Apri"} cartella ${p.name}`} aria-expanded={expandedFolderProjectId===p.id} title={expandedFolderProjectId===p.id?"Chiudi aree del progetto":"Mostra aree del progetto"} onClick={()=>setExpandedFolderProjectId(id=>id===p.id?null:p.id)}><Folder size={17} className="folder-closed-icon"/><FolderOpen size={17} className="folder-open-icon"/></button><button type="button" className="project-select" onClick={()=>{setSelectedProject(p.id);setView("project");setMobileMenu(false)}}><span className="project-name">{p.name}</span><span className="project-number">{(p.areaNames??[]).length}</span></button><button type="button" data-no-drag className="todly-project-menu-trigger" aria-label={`Opzioni progetto ${p.name}`} title="Opzioni progetto" aria-haspopup="menu" onClick={e=>{const rect=e.currentTarget.getBoundingClientRect();setTodlyProjectMenu({id:p.id,x:Math.max(12,Math.min(rect.right-214,window.innerWidth-226)),y:Math.max(12,Math.min(rect.bottom+6,window.innerHeight-230))})}}><MoreHorizontal size={17}/></button></div>{expandedFolderProjectId===p.id&&<div className="todly-project-children">{(p.areaNames??[]).map(area=><div key={area} className={`todly-project-child-row ${view==="tasks"&&project===area?"active":""} ${dropClass("child",area,p.id)} ${areaDrag?.source.area===area?"is-dragged":""}`} data-drop="child" data-id={p.id} data-name={area} onPointerDown={startAreaDrag({area})}><button className="todly-project-child" onClick={()=>{setProject(area);setView("tasks");setMobileMenu(false)}}><span className="project-dot" style={areaSettings[area]?.color?{backgroundColor:areaSettings[area].color}:undefined}/><span className="project-name">{area}</span><span className="project-number" aria-label="Attività da completare">{tasks.filter(t=>t.project===area&&!t.archived&&t.status!=="Completato").length}</span></button><button data-no-drag className="todly-project-child-options" title={`Opzioni area ${area}`} onClick={e=>{const rect=e.currentTarget.getBoundingClientRect();setAreaMenu({name:area,x:Math.max(12,Math.min(rect.right-214,window.innerWidth-226)),y:Math.min(rect.bottom+6,window.innerHeight-250)})}}><MoreHorizontal size={15}/></button></div>)}<button className="todly-project-add" onClick={()=>{setAreaModalParent(p.id);setAreaModal(true)}}><Plus size={14}/> Aggiungi area di lavoro</button></div>}</div>)}
        {todlyProjects.some(p=>p.archived)&&<><button className="archived-toggle" onClick={()=>setShowArchivedTodlyProjects(v=>!v)} aria-expanded={showArchivedTodlyProjects}><Archive size={15}/><span>Progetti archiviati</span><small>{todlyProjects.filter(p=>p.archived).length}</small><ChevronDown size={14}/></button>{showArchivedTodlyProjects&&todlyProjects.filter(p=>p.archived).map(p=><div key={p.id} className="project-entry todly-project-entry"><button className="project-select" onClick={()=>{setSelectedProject(p.id);setView("project")}}><Folder size={16}/><span className="project-name">{p.name}</span></button><button className="todly-project-menu-trigger" aria-label={`Opzioni progetto ${p.name}`} onClick={e=>{const rect=e.currentTarget.getBoundingClientRect();setTodlyProjectMenu({id:p.id,x:Math.max(12,Math.min(rect.right-214,window.innerWidth-226)),y:Math.max(12,Math.min(rect.bottom+6,window.innerHeight-230))})}}><MoreHorizontal size={17}/></button></div>)}</>}
      </nav>
      <div className={`side-label projects-label ${areaDropTarget?.kind==="list"?"drop-list":""}`} data-drop="list">AREE DI LAVORO <button onClick={()=>{setAreaModalParent(null);setAreaModal(true)}} aria-label="Aggiungi area di lavoro"><Plus size={15}/></button></div>
      <nav className={`project-nav ${areaDropTarget?.kind==="list"?"drop-list":""}`} aria-label="Aree di lavoro" data-drop="list">
        {unassignedAreas.map(areaRow)}
        {archivedProjects.filter(area=>!todlyProjects.some(p=>(p.areaNames??[]).includes(area))).length>0&&<><button className="archived-toggle" onClick={()=>setShowArchived(v=>!v)} aria-expanded={showArchived}><Archive size={15}/><span>Aree archiviate</span><small>{archivedProjects.length}</small><ChevronDown size={14}/></button>{showArchived&&archivedProjects.filter(area=>!todlyProjects.some(p=>(p.areaNames??[]).includes(area))).map(areaRow)}</>}
      </nav>
        <div className="sidebar-bottom"><div className="user-avatar">{displayName.slice(0,1).toUpperCase()}</div><div className="user-info"><strong>{displayName.split("@")[0]}</strong><span>Il tuo account</span></div><button type="button" onClick={() => void signOut()} disabled={saving} className="logout" aria-label="Esci"><LogOut size={17}/></button></div>
    </aside>
    {pullIndicator&&<div className={`pull-refresh-indicator ${pullIndicator.pane==="menu"?"in-menu":""}`} data-phase={pullIndicator.phase} role="status"><span className="pull-refresh-wheel" aria-hidden="true"/><span className="pull-refresh-label">{pullIndicator.label}</span></div>}
    {areaDrag&&<div className="area-drag-ghost" style={{left:areaDrag.x+14,top:areaDrag.y+10}} aria-hidden="true">{areaDrag.source.area}</div>}
    {mobileMenu&&<button className="mobile-scrim" onClick={()=>setMobileMenu(false)} aria-label="Chiudi menu"/>}
    <section ref={mainRef} className="main-area">
      <header className="topbar"><button className="menu-toggle" onClick={()=>setMobileMenu(true)} aria-label="Apri menu"><Menu size={20}/></button><div className="breadcrumb"><button type="button" className="breadcrumb-link" onClick={()=>{setView("overview");setProject("Tutte le aree")}}>Il mio spazio</button><ChevronRight size={15}/>{parentTodlyProject&&<><button type="button" className="breadcrumb-link" onClick={()=>{setSelectedProject(parentTodlyProject.id);setView("project");setMobileMenu(false)}}>{parentTodlyProject.name}</button><ChevronRight size={15}/></>}<span>{heading}</span></div><div className="top-actions"><div className="top-date"><CalendarDays size={16}/>{today}</div></div></header>
      <div className="workspace">
        <div className="page-heading"><div><div className="eyebrow muted-eyebrow">{view==="overview"?today.toUpperCase():"IL TUO LAVORO, IN ORDINE"}</div><h1>{heading}</h1><p>{view==="overview"?"Una vista chiara di quello che hai in corso.":"Ritrova tutto, senza dover cercare tra i fogli."}</p></div><button className="primary-button add-task-button" aria-label="Aggiungi attività" title="Aggiungi attività" onClick={()=>openEditor()}><Plus size={17} aria-hidden="true"/><span className="add-task-label">Aggiungi attività</span></button><button type="button" className="export-button" aria-label="Esporta attività" title="Esporta attività" onClick={() => exportTasksXlsx(view==="project"?projectTasks:view === "overview" || project === "Tutte le aree" ? tasks : tasks.filter(task => task.project === project))}><Download size={17} aria-hidden="true"/><span>Esporta</span></button></div>
        {error&&<div className="error-banner"><span>{error}</span><button onClick={()=>void load()}>Riprova</button><button aria-label="Chiudi" onClick={()=>setError("")}><X size={16}/></button></div>}
        {loading?<div className="loading-card"><span className="loader"/> Sto preparando le tue attività…</div>:<>
          {view==="overview"&&<>
            <div className="overview-grid">
              <div className="welcome-card"><div className="welcome-icon"><Sparkles size={19}/></div><div className="eyebrow">BENTORNATO</div><h2>Un passo alla volta.</h2><p>Hai <strong>{open.length} attività aperte</strong> nelle tue aree. Comincia da quella che conta di più oggi.</p><button onClick={()=>{setView("tasks");setStatus("Da iniziare")}}>Vai alle attività <ChevronRight size={16}/></button><div className="welcome-orbit orbit-one"/><div className="welcome-orbit orbit-two"/></div>
              <div className="stats-panel"><div className="stats-head"><span>Il tuo spazio</span><MoreHorizontal size={19}/></div><div className="stat-line"><div className="stat-icon blue"><ListTodo size={18}/></div><div><span>Attività aperte</span><strong>{open.length}</strong></div><span className="stat-tail">in tutte le aree</span></div><div className="stat-line"><div className="stat-icon peach"><Clock3 size={18}/></div><div><span>In corso</span><strong>{activeTasks.filter(t=>t.status==="In corso").length}</strong></div><span className="stat-tail">da portare avanti</span></div><div className="stat-line"><div className="stat-icon green"><CheckCircle2 size={18}/></div><div><span>Completate</span><strong>{done.length}</strong></div><span className="stat-tail">ottimo lavoro</span></div></div>
            </div>
            <section className="content-card focus-card task-manager"><div className="section-head"><div><div className="section-kicker">INSERITE DI RECENTE</div><h2>Attività recenti</h2></div><button className="text-link" onClick={()=>{setView("tasks");setStatus("Tutte")}}>Vedi tutte <ChevronRight size={15}/></button></div><div className="filters-row modern-filter-bar overview-filters"><div className="search-box"><Search size={17}/><input autoComplete="off" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cerca attività…"/></div><label className="filter-select full-click-filter modern-filter-control"><select autoComplete="off" aria-label="Priorità" value={priorityFilter} onChange={e=>setPriorityFilter(e.target.value as typeof priorityFilter)}><option value="Tutte">Priorità</option>{priorities.filter(p=>p!=="Tutte").map(p=><option key={p} value={p}>{p}</option>)}</select><ChevronDown className="filter-chevron" size={14}/></label><label className="filter-select full-click-filter modern-filter-control"><select autoComplete="off" aria-label="Stato" value={status} onChange={e=>setStatus(e.target.value as typeof status)}><option value="Tutte">Stato</option>{statuses.filter(v=>v!=="Tutte").map(v=><option key={v} value={v}>{v}</option>)}</select><ChevronDown className="filter-chevron" size={14}/></label></div><AggregateAreaFilter areas={projects} selected={effectiveAggregateSelection} onChange={updateAggregateAreas} counts={Object.fromEntries(projects.map(a=>[a,tasks.filter(t=>!t.archived&&t.project===a).length]))}/><div className="list-subhead"><span>{recent.length} attività</span><SortHeader sort={taskSort} onSort={sortBy}/></div><div className="task-list">{recent.map(t=><TaskRow key={t.id} task={t} showCreatedDate onToggle={()=>patchTask({...t,status:t.status==="Completato"?"Da iniziare":"Completato"})} onEdit={()=>openEditor(t)} onMenu={button=>showTaskMenu(t,button)} onChange={changes=>patchTask({...t,...changes})}/>)}{recent.length===0&&<EmptyState onAdd={()=>openEditor()}/>}</div></section>
            <div className="lower-grid"><section className="content-card area-card"><div className="section-head"><div><div className="section-kicker">TUTTO A PORTATA DI MANO</div><h2>Le tue aree</h2></div><button className="icon-plain"><MoreHorizontal size={19}/></button></div><div className="area-list">{projects.slice(0,5).map((p,i)=><button key={p} className="area-item" onClick={()=>{setProject(p);setView("tasks")}}><span className={`area-icon area-${i%4}`} style={areaSettings[p]?.color?{color:areaSettings[p].color}:undefined}><Folder size={17}/></span><span className="area-title">{p}<small>{tasks.filter(t=>t.project===p&&!t.archived&&t.status!=="Completato").length} attività aperte</small></span><ChevronRight size={17}/></button>)}</div></section><section className="content-card progress-card"><div className="section-kicker">PICCOLI TRAGUARDI</div><h2>Ogni cosa al suo posto.</h2><p>Hai completato <strong>{done.length}</strong> attività. Continua con il tuo ritmo.</p><div className="progress-track"><span style={{width:`${activeTasks.length?Math.max(4,done.length/activeTasks.length*100):0}%`}}/></div><div className="progress-label"><span>Completate</span><strong>{activeTasks.length?Math.round(done.length/activeTasks.length*100):0}%</strong></div></section></div>
          </>}
          {view==="project"&&<section className="content-card task-manager"><div className="section-head"><div><div className="section-kicker">ATTIVITÀ DEL PROGETTO</div><h2>{currentTodlyProject?.name}</h2><p>{projectTasks.length} attività in {projectAreas.length} aree di lavoro</p></div></div><div className="filters-row modern-filter-bar"><div className="search-box"><Search size={17}/><input autoComplete="off" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cerca attività…"/></div><label className="filter-select full-click-filter modern-filter-control"><select autoComplete="off" aria-label="Priorità" value={priorityFilter} onChange={e=>setPriorityFilter(e.target.value as typeof priorityFilter)}><option value="Tutte">Priorità</option>{priorities.filter(p=>p!=="Tutte").map(p=><option key={p} value={p}>{p}</option>)}</select><ChevronDown className="filter-chevron" size={14}/></label><label className="filter-select full-click-filter modern-filter-control"><select autoComplete="off" aria-label="Stato" value={status} onChange={e=>setStatus(e.target.value as typeof status)}><option value="Tutte">Stato</option>{statuses.filter(v=>v!=="Tutte").map(v=><option key={v} value={v}>{v}</option>)}</select><ChevronDown className="filter-chevron" size={14}/></label></div>{areaFilter}<div className="list-subhead"><span>{displayedProjectTasks.length} attività</span><SortHeader sort={taskSort} onSort={sortBy}/></div><div className="task-list">{displayedProjectTasks.map(t=><TaskRow key={t.id} task={t} showCreatedDate onToggle={()=>patchTask({...t,status:t.status==="Completato"?"Da iniziare":"Completato"})} onEdit={()=>openEditor(t)} onMenu={button=>showTaskMenu(t,button)} onChange={changes=>patchTask({...t,...changes})}/>)}{displayedProjectTasks.length===0&&<EmptyState onAdd={()=>openEditor()}/>}</div></section>}
                    {view==="tasks"&&<section className="content-card task-manager"><div className="filters-row modern-filter-bar"><div className="search-box"><Search size={17}/><input autoComplete="off" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cerca attività…"/></div><label className="filter-select full-click-filter modern-filter-control"><select autoComplete="off" aria-label="Priorità" value={priorityFilter} onChange={e=>setPriorityFilter(e.target.value as typeof priorityFilter)}><option value="Tutte">Priorità</option>{priorities.filter(p=>p!=="Tutte").map(p=><option key={p} value={p}>{p}</option>)}</select><ChevronDown className="filter-chevron" size={14}/></label><label className="filter-select full-click-filter modern-filter-control"><select autoComplete="off" aria-label="Stato" value={status} onChange={e=>setStatus(e.target.value as typeof status)}><option value="Tutte">Stato</option>{statuses.filter(v=>v!=="Tutte").map(v=><option key={v} value={v}>{v}</option>)}</select><ChevronDown className="filter-chevron" size={14}/></label></div>{project==="Tutte le aree"&&areaFilter}<button className={`archive-tasks-toggle ${archivedTasks?"selected":""}`} onClick={()=>setArchivedTasks(v=>!v)}><Archive size={14}/>{archivedTasks?"Torna alle attività":"Attività archiviate"}</button><div className="list-subhead"><span>{filtered.length} {filtered.length===1?"attività":"attività"}</span><SortHeader sort={taskSort} onSort={sortBy}/></div><div className="task-list">{filtered.map(t=><TaskRow key={t.id} task={t} showCreatedDate onToggle={()=>patchTask({...t,status:t.status==="Completato"?"Da iniziare":"Completato"})} onEdit={()=>openEditor(t)} onMenu={button=>showTaskMenu(t,button)} onChange={changes=>patchTask({...t,...changes})}/>)}{filtered.length===0&&<EmptyState onAdd={()=>openEditor()}/>}</div></section>}
        </>}
        <footer className="page-footer">Todly <span>·</span> Le tue attività restano private e si salvano automaticamente.</footer>
      </div>
    </section>
    {todlyProjectMenu&&<><button className="area-menu-scrim" aria-label="Chiudi opzioni progetto" onClick={()=>setTodlyProjectMenu(null)}/><div role="menu" className="area-context-menu" style={{left:todlyProjectMenu.x,top:todlyProjectMenu.y}}>
      <button role="menuitem" disabled={projectActionBusy} onClick={()=>void todlyProjectAction("renameTodlyProject",todlyProjectMenu.id)}><Pencil size={15}/>Rinomina</button>
      <button role="menuitem" disabled={projectActionBusy} onClick={()=>void todlyProjectAction("pinTodlyProject",todlyProjectMenu.id,!todlyProjects.find(p=>p.id===todlyProjectMenu.id)?.pinned)}>{todlyProjects.find(p=>p.id===todlyProjectMenu.id)?.pinned?<PinOff size={15}/>:<Pin size={15}/>} {todlyProjects.find(p=>p.id===todlyProjectMenu.id)?.pinned?"Rimuovi dall’alto":"Fissa in alto"}</button>
      <button role="menuitem" disabled={projectActionBusy} onClick={()=>void todlyProjectAction("archiveTodlyProject",todlyProjectMenu.id,!todlyProjects.find(p=>p.id===todlyProjectMenu.id)?.archived)}>{todlyProjects.find(p=>p.id===todlyProjectMenu.id)?.archived?<ArchiveRestore size={15}/>:<Archive size={15}/>} {todlyProjects.find(p=>p.id===todlyProjectMenu.id)?.archived?"Ripristina progetto":"Archivia progetto"}</button>
      <button role="menuitem" disabled={projectActionBusy} className="delete-area" onClick={()=>void todlyProjectAction("deleteTodlyProject",todlyProjectMenu.id)}><Trash2 size={15}/>Elimina progetto</button>
    </div></>}
    {areaMenu&&<><button className="area-menu-scrim" aria-label="Chiudi opzioni area" onClick={()=>setAreaMenu(null)}/><div role="menu" className="area-context-menu" style={{left:areaMenu.x,top:areaMenu.y}}>
      <label className="move-task-label"><span><Folder size={15}/>Sposta in un progetto</span><select aria-label="Sposta area in un progetto" value="" onChange={e=>{if(e.target.value){void changeProjectArea(areaMenu.name,"addAreaToTodlyProject",e.target.value);setAreaMenu(null)}}}><option value="" disabled>Seleziona progetto…</option>{todlyProjects.filter(p=>!(p.areaNames??[]).includes(areaMenu.name)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {todlyProjects.some(p=>(p.areaNames??[]).includes(areaMenu.name))&&<button role="menuitem" onClick={()=>{const owner=todlyProjects.find(p=>(p.areaNames??[]).includes(areaMenu.name));if(owner)void changeProjectArea(areaMenu.name,"removeAreaFromTodlyProject",owner.id);setAreaMenu(null)}}><ArrowRightLeft size={15}/>Rimuovi dal progetto</button>}
      <button role="menuitem" autoFocus onClick={()=>void areaAction("renameProject",areaMenu.name)}><Pencil size={15}/>Rinomina</button>
      <button role="menuitem" onClick={()=>void areaAction("archiveProject",areaMenu.name,!areaSettings[areaMenu.name]?.archived)}>{areaSettings[areaMenu.name]?.archived?<ArchiveRestore size={15}/>:<Archive size={15}/>} {areaSettings[areaMenu.name]?.archived?"Ripristina area":"Archivia area"}</button>
      <button role="menuitem" className="delete-area" onClick={()=>void areaAction("deleteProject",areaMenu.name)}><Trash2 size={15}/>Elimina area</button>
    </div></>}
    {taskMenu&&<><button className="area-menu-scrim" aria-label="Chiudi opzioni attività" onClick={()=>setTaskMenu(null)}/><div role="menu" ref={taskMenuRef} className="area-context-menu task-context-menu" style={{left:taskMenu.x,top:taskMenu.y}}>
      <button role="menuitem" autoFocus disabled={saving} onClick={()=>{const task=taskMenu.task;setTaskMenu(null);openEditor(task)}}><Pencil size={15}/>Modifica</button>
      <label className="move-task-label"><span><ArrowRightLeft size={15}/>Sposta in un’altra area</span><select aria-label="Area di destinazione" value="" disabled={saving} onChange={e=>{if(e.target.value)taskAction(taskMenu.task,{project:e.target.value})}}><option value="" disabled>Scegli area…</option>{projects.filter(p=>p!==taskMenu.task.project).map(p=><option key={p}>{p}</option>)}</select></label>
      <button role="menuitem" disabled={saving} onClick={()=>taskAction(taskMenu.task,{pinned:!taskMenu.task.pinned})}>{taskMenu.task.pinned?<PinOff size={15}/>:<Pin size={15}/>} {taskMenu.task.pinned?"Rimuovi dall’alto":"Fissa in alto"}</button>
      <button role="menuitem" disabled={saving} onClick={()=>taskAction(taskMenu.task,{archived:!taskMenu.task.archived})}>{taskMenu.task.archived?<ArchiveRestore size={15}/>:<Archive size={15}/>} {taskMenu.task.archived?"Ripristina attività":"Archivia attività"}</button>
      <button role="menuitem" className="delete-area" disabled={saving} onClick={()=>{const task=taskMenu.task;setTaskMenu(null);if(window.confirm(`Eliminare l’attività “${task.title}”?`))removeTask(task.id)}}><Trash2 size={15}/>Elimina attività</button>
    </div></>}
    {projectModal&&<ProjectModal busy={creatingProject} onClose={()=>{if(!creatingProject)setProjectModal(false)}} onCreate={createTodlyProject}/>}
    {areaModal&&<AreaModal busy={areaBusy} onClose={()=>{if(!areaBusy)setAreaModal(false)}} onCreate={async(name,color)=>{
      setAreaBusy(true);
      try {
        const response=await writeTasks({method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"createProject",name,color,projectId:areaModalParent})});
        const data=await response.json() as {error?:string;project?:string;settings?:AreaSettings[string];parent?:TodlyProject};
        if(!response.ok||!data.project||!data.settings)throw new Error(data.error||"Non riesco a creare l’area. Riprova.");
        setAreaSettings(old=>({...old,[data.project!]:data.settings!}));if(data.parent)setTodlyProjects(items=>items.map(p=>p.id===data.parent!.id?data.parent!:p));setProject(data.project);setView("tasks");setStatus("Tutte");setQuery("");setTaskSort(null);setPriorityFilter("Tutte");setArchivedTasks(false);setMobileMenu(false);setAreaModal(false);
      } finally {setAreaBusy(false)}
    }}/>}
    {modal&&<TaskModal task={editing} todlyProjects={todlyProjects} defaultProject={view==="tasks"&&project!=="Tutte le aree"?project:"Personale"} projects={projects} saving={saving} onClose={()=>{setModal(false);setEditing(null)}} onSave={task=>{if(editing)patchTask({...editing,...task} as Task);else createTask(task);setModal(false);setEditing(null)}}/>}
  </main>;
}


function AggregateAreaFilter({areas,selected,onChange,counts}:{areas:string[];selected:string[];onChange:(areas:string[])=>void;counts?:Record<string,number>}){
  const toggle=(area:string)=>onChange(selected.includes(area)?selected.filter(a=>a!==area):[...selected,area]);
  return <div className="aggregate-area-chips" role="group" aria-label="Filtra per area di lavoro"><button type="button" className={selected.length===0?"active":""} aria-pressed={selected.length===0} onClick={()=>onChange([])}>Tutte{counts? ` ${Object.values(counts).reduce((a,b)=>a+b,0)}`:""}</button>{areas.map(area=><button type="button" key={area} className={selected.includes(area)?"active":""} aria-pressed={selected.includes(area)} onClick={()=>toggle(area)}>{area}{counts?` ${counts[area]??0}`:""}</button>)}</div>;
}
/** Priority/status pill that opens a small neutral menu (instead of the browser's coloured native list). */
function PillSelect({className,label,value,options,onChange,children}:{className:string;label:string;value:string;options:string[];onChange:(value:string)=>void;children:ReactNode}){
  const [menu,setMenu]=useState<{x:number;y:number;up:boolean}|null>(null);
  const ref=useRef<HTMLButtonElement>(null);
  const isOpen=!!menu;
  // While open, the menu follows its pill when the page scrolls or resizes.
  useEffect(()=>{if(!isOpen)return;const key=(e:KeyboardEvent)=>{if(e.key==="Escape")setMenu(null)};const follow=()=>setMenu(m=>m&&place());window.addEventListener("keydown",key);window.addEventListener("resize",follow);window.addEventListener("scroll",follow,true);return()=>{window.removeEventListener("keydown",key);window.removeEventListener("resize",follow);window.removeEventListener("scroll",follow,true)}},[isOpen]);
  useEffect(()=>{if(isOpen)document.querySelector<HTMLButtonElement>(".pill-menu [data-current]")?.focus({preventScroll:true})},[isOpen]);
  function place(){const r=ref.current!.getBoundingClientRect(),h=options.length*35+12,up=r.bottom+6+h>window.innerHeight-8;return {x:r.left+r.width/2,y:up?r.top-6:r.bottom+6,up}}
  const open=()=>setMenu(m=>m?null:place());
  return <><button type="button" ref={ref} className={`${className} pill-select`} aria-haspopup="listbox" aria-expanded={!!menu} aria-label={label} title={label} onClick={open}>{children}</button>
    {menu&&<><button type="button" className="pill-menu-scrim" aria-label="Chiudi" onClick={()=>setMenu(null)}/><div role="listbox" aria-label={label} className={`pill-menu ${menu.up?"up":""}`} style={{left:menu.x,top:menu.y}}>{options.map(o=><button type="button" role="option" aria-selected={o===value} key={o} className={o===value?"selected":""} data-current={o===value||undefined} onClick={()=>{setMenu(null);if(o!==value)onChange(o)}}><span>{o}</span>{o===value&&<Check size={13}/>}</button>)}</div></>}
  </>;
}
function TaskRow({task,onToggle,onEdit,onMenu,onChange,showCreatedDate=false}:{task:Task;onToggle:()=>void;onEdit:()=>void;onMenu:(button:HTMLButtonElement)=>void;onChange:(changes:Partial<Task>)=>void;showCreatedDate?:boolean}){return <div className={`task-row ${showCreatedDate?"has-created-date":""} ${task.priority==="Di routine"?"is-routine":""} ${task.pinned?"is-pinned":""} ${task.status==="Completato"?"is-done":""}`}><button className={`task-check ${task.status==="Completato"?"checked":""}`} onClick={onToggle} aria-label={task.status==="Completato"?"Segna da fare":"Segna completata"}>{task.status==="Completato"&&<Check size={13}/>}</button><button className="task-main" onClick={onEdit}><span className="task-title">{task.pinned&&<Pin size={12} className="task-pin-indicator"/>}{task.title}</span><span className="task-meta">{task.priority==="Di routine"&&<span className="routine-caption"><Repeat2 size={12}/>Ogni giorno <i>·</i> </span>}{task.project}{task.category?<> <i>·</i> {task.category}</>:null}{task.dueDate&&<> <i>·</i> Scadenza {italianDate(task.dueDate)}</>}{!showCreatedDate&&task.createdAt&&<> <i>·</i> Creata {italianDate(task.createdAt.slice(0,10))}</>}</span>{task.description&&<span className="task-description-preview">{task.description}</span>}</button>{showCreatedDate&&<span className="task-created-date">{creationLabel(task.createdAt)}</span>}<PillSelect className={`priority-pill priority-${task.priority==="Di routine"?"routine":task.priority.toLowerCase()}`} label={`Cambia priorità di ${task.title}`} value={task.priority} options={["Alta","Media","Bassa","Di routine"]} onChange={v=>onChange({priority:v as Task["priority"]})}>{task.priority}</PillSelect><PillSelect className={`status-pill status-${task.status=== "Completato"?"done":task.status==="In corso"?"progress":"todo"}`} label={`Cambia stato di ${task.title}`} value={task.status} options={["Da iniziare","In corso","Completato"]} onChange={v=>onChange({status:v as Task["status"]})}><span/>{task.status}</PillSelect><button className="row-more" onClick={e=>onMenu(e.currentTarget)} title="Opzioni attività" aria-label={`Opzioni ${task.title}`} aria-haspopup="menu"><MoreHorizontal size={18}/></button></div>}
function EmptyState({onAdd}:{onAdd:()=>void}){return <div className="empty-state"><div className="empty-mark"><CheckCircle2 size={23}/></div><strong>Qui è tutto in ordine.</strong><span>Aggiungi una nuova attività quando vuoi.</span><button onClick={onAdd}><Plus size={15}/> Nuova attività</button></div>}
function TaskModal({task,defaultProject,projects,todlyProjects,saving,onClose,onSave}:{task:Task|null;defaultProject:string;projects:string[];todlyProjects:TodlyProject[];saving:boolean;onClose:()=>void;onSave:(task:Partial<Task>)=>void}){const [title,setTitle]=useState(task?.title??""),[description,setDescription]=useState(task?.description??""),[project,setProject]=useState(task?.project??defaultProject),[category,setCategory]=useState(task?.category??""),[priority,setPriority]=useState<Task["priority"]>(task?.priority??"Media"),[dueDate,setDueDate]=useState(task?.dueDate??""),[taskStatus,setTaskStatus]=useState<Task["status"]>(task?.status??"Da iniziare"),[projectId,setProjectId]=useState(task?.projectId??"");return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="task-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-head"><div><div className="section-kicker">{task?"MODIFICA ATTIVITÀ":"NUOVO PROMEMORIA"}</div><h2 id="modal-title">{task?"Metti a fuoco.":"Cosa vuoi fare?"}</h2></div><button className="modal-close" onClick={onClose} aria-label="Chiudi"><X size={18}/></button></div><form onSubmit={e=>{e.preventDefault();if(title.trim())onSave({title,description,project,category,priority,dueDate:dueDate||null,status:taskStatus,projectId:projectId||null})}}><label className="form-label">Attività<input autoFocus maxLength={180} required value={title} onChange={e=>setTitle(e.target.value)} placeholder="Es. Preparare la riunione"/></label><label className="form-label">Note<textarea rows={3} maxLength={1200} value={description} onChange={e=>setDescription(e.target.value)} placeholder="Aggiungi qualche dettaglio…"/></label><div className="form-two"><label className="form-label">Area<select value={project} onChange={e=>setProject(e.target.value)}>{[...new Set([task?.project??defaultProject,"Personale",...projects])].map(p=><option key={p}>{p}</option>)}</select></label><label className="form-label">Categoria<input value={category} onChange={e=>setCategory(e.target.value)} placeholder="Facoltativa"/></label></div><label className="form-label">Progetto (facoltativo)<select value={projectId} onChange={e=>setProjectId(e.target.value)}><option value="">Nessun progetto</option>{todlyProjects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><div className="form-two"><label className="form-label">Priorità<select value={priority} onChange={e=>setPriority(e.target.value as Task["priority"])}><option>Alta</option><option>Media</option><option>Bassa</option><option>Di routine</option></select></label><label className="form-label">Data<input type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)}/></label></div>{task&&<label className="form-label">Stato<select value={taskStatus} onChange={e=>setTaskStatus(e.target.value as Task["status"])}><option>Da iniziare</option><option>In corso</option><option>Completato</option></select></label>}<div className="modal-actions"><button type="button" className="cancel-button" onClick={onClose}>Annulla</button><button type="submit" disabled={saving||!title.trim()} className="primary-button">{saving?"Salvataggio…":task?"Salva modifiche":"Aggiungi attività"}</button></div></form></div></div>}


const areaColors=["#adc5d1","#7aa7c7","#3f7cac","#6c8ea4","#8fb9a8","#4f9d69","#c9b37e","#e0a458","#d9776b","#c15b78","#9a7fc1","#7d7d7d"];
function ColorPicker({value,disabled,labelledBy,onChange}:{value:string;disabled?:boolean;labelledBy:string;onChange:(color:string)=>void}){
  const [expanded,setOpen]=useState(false),open=expanded&&!disabled,[draft,setDraft]=useState(value),ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(!open)return;const outside=(event:PointerEvent)=>{if(ref.current&&!ref.current.contains(event.target as Node))setOpen(false)};document.addEventListener("pointerdown",outside);return()=>document.removeEventListener("pointerdown",outside)},[open]);
  // The popover floats over the modal so opening it never changes the modal's size: below the button, or above it when there is no room.
  const triggerRef=useRef<HTMLButtonElement>(null),popoverRef=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{if(!open)return;const place=()=>{const trigger=triggerRef.current,popover=popoverRef.current;if(!trigger||!popover)return;const button=trigger.getBoundingClientRect(),height=popover.offsetHeight,width=popover.offsetWidth,below=button.bottom+8;popover.style.top=`${below+height>window.innerHeight-8&&button.top-8-height>=8?button.top-8-height:below}px`;popover.style.left=`${Math.max(8,Math.min(button.left,window.innerWidth-width-8))}px`};place();window.addEventListener("resize",place);window.addEventListener("scroll",place,true);return()=>{window.removeEventListener("resize",place);window.removeEventListener("scroll",place,true)}},[open]);
  const commit=(text:string)=>{const hex=text.trim().startsWith("#")?text.trim():`#${text.trim()}`;if(/^#[0-9a-f]{6}$/i.test(hex))onChange(hex.toLowerCase())};
  return <div className="color-picker" ref={ref} onKeyDown={event=>{if(event.key==="Escape"&&open){event.stopPropagation();setOpen(false)}}}>
    <button type="button" ref={triggerRef} className="color-trigger" disabled={disabled} aria-labelledby={labelledBy} aria-expanded={open} onClick={()=>{if(!open)setDraft(value);setOpen(!open)}}><span style={{background:value}}/><ChevronDown size={13}/></button>
    {open&&<div className="color-popover" ref={popoverRef} role="dialog" aria-labelledby={labelledBy}>
      <div className="color-swatches">{areaColors.map(swatch=><button key={swatch} type="button" className={swatch===value?"is-selected":""} style={{background:swatch}} aria-label={swatch} aria-pressed={swatch===value} onClick={()=>{onChange(swatch);setOpen(false)}}>{swatch===value&&<Check size={13}/>}</button>)}</div>
      <label className="color-hex">Personalizzato<input value={draft} maxLength={7} spellCheck={false} placeholder="#adc5d1" onChange={event=>{setDraft(event.target.value);commit(event.target.value)}} onBlur={()=>setDraft(value)} onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();setOpen(false)}}}/></label>
    </div>}
  </div>;
}

function ProjectModal({busy,onClose,onCreate}:{busy:boolean;onClose:()=>void;onCreate:(name:string)=>Promise<void>}) {
  const [name,setName]=useState(""),[error,setError]=useState("");
  return <div className="modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)onClose()}}>
    <div className="task-modal todly-create-project-modal" role="dialog" aria-modal="true" aria-labelledby="todly-project-modal-title">
      <div className="modal-head"><h2 id="todly-project-modal-title">Crea progetto</h2><button className="modal-close" type="button" disabled={busy} onClick={onClose} aria-label="Chiudi"><X size={18}/></button></div>
      <form onSubmit={async event=>{event.preventDefault();if(busy||!name.trim())return;setError("");try{await onCreate(name.trim())}catch(failure){setError(failure instanceof Error?failure.message:"Creazione non riuscita")}}}>
        <label className="form-label" htmlFor="todly-project-name">Nome del progetto</label>
        <div className="todly-project-name-field"><Folder size={19}/><input id="todly-project-name" autoFocus maxLength={80} placeholder="Es. Viaggio a Copenaghen" value={name} onChange={event=>setName(event.target.value)} required/></div>
        {error&&<p className="form-error" role="alert">{error}</p>}
        <div className="todly-project-modal-footer"><button className="primary-button" type="submit" disabled={busy||!name.trim()}>{busy?"Creazione…":"Crea progetto"}</button></div>
      </form>
    </div>
  </div>;
}

function AreaModal({busy,onClose,onCreate}:{busy:boolean;onClose:()=>void;onCreate:(name:string,color:string)=>Promise<void>}) {
  const [name,setName]=useState(""),[color,setColor]=useState("#adc5d1"),[error,setError]=useState("");
  return <div className="modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)onClose()}}><div className="task-modal" role="dialog" aria-modal="true" aria-labelledby="area-modal-title">
    <div className="modal-head"><div><div className="section-kicker">AREE DI LAVORO</div><h2 id="area-modal-title">Nuova area di lavoro</h2></div><button className="modal-close" disabled={busy} onClick={onClose} aria-label="Chiudi"><X size={18}/></button></div>
    <form onSubmit={async event=>{event.preventDefault();if(busy)return;setError("");try{await onCreate(name.trim(),color)}catch(failure){setError(failure instanceof Error?failure.message:"Connessione non disponibile. Riprova.")}}}>
      <label className="form-label">Nome dell’area<input autoFocus required maxLength={80} value={name} disabled={busy} onChange={event=>setName(event.target.value)} placeholder="Es. Progetti personali"/></label>
      <div className="form-label"><span id="area-color-label">Colore dell’icona</span><ColorPicker value={color} disabled={busy} labelledBy="area-color-label" onChange={setColor}/></div>
      <div className="area-preview"><Folder size={22} style={{color}} aria-hidden="true"/><span>{name.trim()||"La tua nuova area"}</span></div>
      {error&&<p className="auth-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="cancel-button" disabled={busy} onClick={onClose}>Annulla</button><button type="submit" className="primary-button" disabled={busy||!name.trim()}>{busy?"Creazione…":"Crea area"}</button></div>
    </form>
  </div></div>;
}
// Trigger Cloudflare preview build
