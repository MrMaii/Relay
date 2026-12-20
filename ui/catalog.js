// Build a browsing tree from already indexed notes. A path is only a label and
// a grouping key. Reading a document still goes through its original note id.
export const kinds=['project','global','default','skills','agents']
export const category=n=>kinds.includes(n.category)?n.category:
  n.skill?'skills':/^agents?(\.override)?\.md$/i.test(n.name)?'agents':n.project?'project':/^(memory|memory_summary)\.md$/i.test(n.name)?'default':'global'
const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
const norm=s=>String(s||'').replaceAll('\\','/').replace(/\/+$/,'')
const lower=s=>s.toLowerCase()
const display=s=>s.replaceAll('/','\\')
const node=(id,name,detail='')=>({id,name,detail,notes:[],files:[],children:new Map()})
function branch(parent,id,label,detail,n){
  if(!parent.children.has(id))parent.children.set(id,node(id,label,detail))
  const group=parent.children.get(id)
  group.notes.push(n)
  return group
}
function route(n,projects){
  const kind=category(n),pid=n.project,p=projects[pid]
  const home=norm(p?.path),dir=norm(n.path).split('/').slice(0,-1).join('/')
  const chunks=dir.split('/'),keys=chunks.map(lower)
  const provider=n.kind==='claude'?'Claude':'Codex'
  let title=p?.name||n.origin||provider,detail=p?.path||display(dir)
  let root=dir,id='p/'+pid
  if(kind==='skills'){
    title=n.skill||chunks.at(-1)
    const base=keys.lastIndexOf('skills')
    let index=keys.indexOf(lower(title),Math.max(0,base+1))
    if(index<0)index=keys.lastIndexOf(lower(title))
    if(index>=0)root=chunks.slice(0,index+1).join('/')
    id=n.kind+'/'+(pid||'')+'/'+lower(root)
    detail=[p?.name,n.origin,display(root)].filter(Boolean).join('  ·  ')
  }else if(pid){
    if(home&&(lower(dir)===lower(home)||lower(dir).startsWith(lower(home)+'/')))root=home
    else{
      // Claude stores automatic notes separately from the project directory.
      const index=keys.indexOf('memory',Math.max(0,keys.lastIndexOf('projects')+1))
      if(index>=0)root=chunks.slice(0,index).join('/')
    }
  }else{
    const index=keys.findLastIndex(k=>k==='.claude'||k==='memories')
    if(index>=0)root=chunks.slice(0,index+1).join('/')
    id=n.kind+'/'+(n.origin||'')+'/'+lower(root)
    if(kind==='agents')title='全局 · '+title
    detail=display(root)
  }
  const folders=dir.slice(root.length).split('/').filter(Boolean)
  return {id,title,detail,root,folders}
}

function addFile(box,n,projects){
  const {id,title,detail,root,folders}=route(n,projects)
  let cursor=branch(box,id,title,detail,n),path=root
  for(const name of folders){
    path+='/'+name
    cursor=branch(cursor,lower(path),name,display(path),n)
  }
  cursor.files.push(n)
}
function catalog(notes){
  const tree=node('all','全部')
  tree.notes=notes
  for(const id of kinds)tree.children.set(id,{...node(id,id),loaded:0})
  for(const n of notes)tree.children.get(category(n)).notes.push(n)
  return tree
}
export function contents(folder){
  const byName=(a,b)=>collator.compare(a.name,b.name)||collator.compare(a.detail||a.path,b.detail||b.path)
  return [...Array.from(folder.children.values()).sort(byName),...folder.files.slice().sort(byName)]
}

// A desktop project can own several folders. Keep a single view of this
// relationship for the session link, scope selector and archive results.
// Indexed records are immutable between local refreshes.
const indexes=new WeakMap()
export function library(state){
  if(indexes.has(state))return indexes.get(state)
  const byPath=new Map(),owners=new Map(),folders=new Map()
  const unique=(map,id,val)=>{
    if(!map.has(id))map.set(id,new Set())
    map.get(id).add(val)
  }
  const key=s=>lower(norm(s))
  for(const item of Object.values(state.projects))if(item.path)unique(byPath,key(item.path),item.id)
  for(const item of Object.values(state.workspaces||{})){
    for(const root of item.roots)for(const pid of byPath.get(key(root))||[])unique(owners,pid,item.id)
  }
  for(const c of state.chats)if(c.workspace&&c.project&&state.workspaces?.[c.workspace])
    unique(owners,c.project,c.workspace)
  for(const n of state.notes){
    const pid=n.project||'global'
    for(const id of [pid,...(owners.get(pid)||[])]){
      if(!folders.has(id))folders.set(id,[])
      folders.get(id).push(n)
    }
  }
  const files=id=>id?folders.get(id)||[]:state.notes
  const choices=map=>Object.values(map||{}).filter(item=>files(item.id).length)
    .sort((a,b)=>(b.updated||0)-(a.updated||0)||collator.compare(a.name,b.name))
  const terms=new WeakMap()
  const searchText=(n,types)=>{
    if(!terms.has(n))terms.set(n,lower([n.name,n.skill,n.path,n.origin,n.kind,
      state.projects[n.project]?.name||'全局记忆',types[category(n)]].join(' ')))
    return terms.get(n)
  }
  // The five plaques only need counts. Build deeper levels in short idle
  // slices. Opening any folder directly completes just that category.
  let last
  function populate(box,end=box.notes.length){
    while(box.loaded<end)addFile(box,box.notes[box.loaded++],state.projects)
    return box
  }
  function warm(tree,types){
    if(!globalThis.requestIdleCallback||tree.notes.length<300)return
    let cursor=0
    const boxes=Array.from(tree.children.values())
    function chunk(deadline){
      if(tree!==last.tree)return
      const start=performance.now()
      while(deadline.timeRemaining()>1.5&&performance.now()-start<3){
        if(cursor<tree.notes.length){
          const end=Math.min(tree.notes.length,cursor+50)
          while(cursor<end)searchText(tree.notes[cursor++],types)
          continue
        }
        const box=boxes.find(b=>b.loaded<b.notes.length)
        if(!box)return
        populate(box,Math.min(box.notes.length,box.loaded+32))
      }
      requestIdleCallback(chunk)
    }
    requestIdleCallback(chunk)
  }
  const index={
    files,local:choices(state.projects),desktop:choices(state.workspaces),
    populate,
    root(scope,platform,types){
      if(last?.scope===scope&&last?.platform===platform)return last.tree
      const source=files(scope)
      const tree=catalog(platform==='all'?source:source.filter(n=>n.kind===platform))
      last={scope,platform,tree}
      warm(tree,types)
      return tree
    },
    documents(dir,query,types){
      // Caching the last sort also keeps an exact result order as a user
      // narrows or clears the search. Never sort the source records in place.
      if(!dir.recent)dir.recent=dir.notes.slice().sort((a,b)=>b.updated-a.updated||a.path.localeCompare(b.path))
      const q=lower(query.trim())
      return q?dir.recent.filter(n=>searchText(n,types).includes(q)):dir.recent
    }
  }
  indexes.set(state,index)
  return index
}
