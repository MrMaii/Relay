// Quick search is scoped to a single read of the local index. Prefer exact
// visible names before considering origins and directory metadata.
const fold=s=>String(s||'').trim().toLowerCase()
const segments=path=>String(path||'').split(/[\\/]/).filter(Boolean)
const pack=(item,names,context=[],paths=[],extra={})=>({
  item,names:names.map(fold).filter(Boolean),context:context.map(fold).filter(Boolean),
  paths:paths.map(fold).filter(Boolean),...extra
})
function rank(e,q){
  if(!q||e.names.includes(q))return 0
  if(e.names.some(s=>s.startsWith(q)))return 1
  if(e.names.some(s=>s.includes(q)))return 2
  if(e.context.includes(q))return 3
  if(e.context.some(s=>s.includes(q)))return 4
  if(e.paths.some(s=>s.includes(q)))return 5
  return -1
}
function matches(list,q){
  if(!q)return {best:0,rows:list}
  const buckets=[[],[],[],[],[],[]]
  for(const row of list){
    const score=rank(row,q)
    if(score>=0)buckets[score].push(row)
  }
  return {best:buckets.findIndex(group=>group.length),rows:buckets.flat()}
}
export function finder({dialog,modal,searchField,button,ib,icon,esc,empty,marksFor,sessionRow,noteRow,
                         getState,sessionProjects,projectOf,projectName,noteName,vendors}){
  const field=()=>dialog.querySelector('#quick')
  const body=()=>dialog.querySelector('.dlgbody')
  let cache,more,previous,index=0
  function indexRows(){
    const state=getState(),origins=new Map(),accounts=new Map(state.accounts.map(a=>[a.id,a]))
    const chats=state.chats.map(c=>{
      const key=projectOf(c)
      if(!origins.has(key))origins.set(key,new Set())
      origins.get(key).add(c.kind)
      return pack(c,[c.title],[projectName(key),accounts.get(c.account)?.label])
    })
    const profiles=state.accounts.map(a=>{
      const leaf=segments(a.folder).at(-1)
      return pack(a,[a.label],[a.kind,a.identity,leaf],[a.folder])
    })
    const projects=Object.values(sessionProjects())
      .filter(p=>p.roots||origins.has(p.id)||!p.count)
      .sort((a,b)=>b.updated-a.updated)
      .map(p=>pack(p,[p.name],[],[p.path],{
        marks:origins.has(p.id)?[...origins.get(p.id)].sort().map(marksFor).join(''):p.roots?marksFor('codex'):icon('layers')
      }))
    const notes=state.notes.map(n=>pack(n,[n.name,n.skill,noteName(n)],[n.origin,n.project&&projectName(n.project)],[n.path]))
    return [
      {id:'accounts',name:'账号',limit:5,list:profiles,row:accountRow},
      {id:'projects',name:'项目',limit:5,list:projects,row:projectRow},
      {id:'chats',name:'会话',limit:10,list:chats,row:entry=>sessionRow(entry.item,true)},
      {id:'notes',name:'记忆',limit:5,list:notes,row:entry=>noteRow(entry.item)}
    ]
  }
  function accountRow({item:a}){
    return '<button data-action="account" data-id="'+esc(a.id)+'" class="menuitem" title="'+esc(a.label)+'">'+
      marksFor(a.kind)+'<span class="cut">'+esc(a.label)+'</span><small>'+(a.hidden?'已隐藏':a.running?'运行中':vendors[a.kind])+'</small></button>'
  }
  function projectRow({item:p,marks}){
    const root=p.roots?.[0]||p.path
    return '<button class="menuitem quickProject" data-action="projectGo" data-id="'+esc(p.id)+'" title="'+esc(p.path)+'">'+
      '<span class="marks">'+marks+'</span><span class="grow cut"><b class="cut">'+esc(p.name)+'</b>'+
      '<small class="cut">'+esc(root)+'</small></span>'+
      (p.roots?.length>1?'<small>'+p.roots.length+' 个目录</small>':'')+icon('chevron-right')+'</button>'
  }
  function select(i,scroll=false){
    const hits=dialog.querySelectorAll('#hits button'),input=field()
    index=hits.length?(i+hits.length)%hits.length:0
    for(const row of hits){
      const isActive=row===hits[index]
      row.classList.toggle('current',isActive)
      row.setAttribute('aria-selected',isActive)
    }
    if(hits[index]){
      input.setAttribute('aria-activedescendant',hits[index].id)
      if(scroll)hits[index].scrollIntoView({block:'nearest'})
    }else input.removeAttribute('aria-activedescendant')
  }
  function draw(value,position=0){
    const q=fold(value)
    const allowPath=/[\\/]/.test(q)
    const groups=cache.map(g=>{
      const match=matches(g.list,q)
      // Common parent paths like AppData/RelayDesk match every account.
      // Keep full-path lookup when a path was actually typed.
      const rows=g.id!=='accounts'||!q||allowPath?match.rows:match.rows.filter(r=>rank(r,q)!==5)
      return {...g,...match,rows}
    }).filter(g=>g.rows.length).sort((a,b)=>a.best-b.best)
    const box=dialog.querySelector('#hits')
    box.innerHTML=groups.map(g=>{
      const n=g.limit+(more[g.id]||0)
      const hidden=g.rows.length-n
      return '<div class="navgroup" role="presentation">'+g.name+'</div>'+g.rows.slice(0,n).map(g.row).join('')+
        (hidden>0&&q?button('moreHits','更多'+g.name+' · 剩余 '+hidden,'chevron-down','link moreHits',g.id):'')
    }).join('')||empty('没有匹配结果')
    box.querySelectorAll('button').forEach((b,i)=>{b.id='hit-'+i;b.setAttribute('role','option')})
    select(position)
  }
  function open(saved){
    const value=saved?.query||''
    modal('快速查找',searchField('quick','输入账号、项目、会话标题或记忆文件名',value)+
      '<div role="listbox" id="hits" aria-label="匹配结果"></div>','',true)
    cache=indexRows()
    more=saved?.more||{}
    const el=field()
    el.setAttribute('role','combobox')
    el.setAttribute('aria-expanded','true')
    el.setAttribute('aria-controls','hits')
    el.setAttribute('aria-autocomplete','list')
    el.focus({preventScroll:true})
    draw(value,saved?.index)
    if(saved){
      body().scrollTop=saved.top
      el.setSelectionRange(saved.start,saved.end)
    }
  }
  function moreHits(id,b){
    const before=body().scrollTop,at=[...dialog.querySelectorAll('#hits button')].indexOf(b)
    more[id]=(more[id]||0)+20
    draw(field().value,at)
    field().focus({preventScroll:true})
    body().scrollTop=before
    select(at,true)
  }
  function capture(b){
    if(!b.closest('#hits')||!['chat','account','note'].includes(b.dataset.action))return
    const el=field()
    return {query:el.value,start:el.selectionStart,end:el.selectionEnd,more,top:body().scrollTop,
      index:[...dialog.querySelectorAll('#hits button')].indexOf(b)}
  }
  function remember(entry){
    if(!entry||!dialog.open||field())return
    previous=entry
    dialog.querySelector('.dlghead').insertAdjacentHTML('afterbegin',ib('backToHits','arrow-left','返回查找结果 (Alt + ←)'))
  }
  function back(){
    if(!previous)return false
    open(previous)
    return true
  }
  function key(e){
    if(e.isComposing)return
    if(e.key==='Enter'){
      e.preventDefault()
      dialog.querySelector('#hits .current')?.click()
    }else if(['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault()
      select(index+(e.key==='ArrowUp'?-1:1),true)
    }
  }
  return {
    search:()=>open(),back,moreHits,capture,remember,key,
    input:value=>{more={};draw(value);body().scrollTop=0},
    reset:()=>{cache=null;previous=null;more=null}
  }
}
