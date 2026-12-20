import {finder} from './finder.js'
import {library,contents,category,kinds} from './catalog.js'
import {initial,firstAccounts,readState,post} from './startup.js'
import {connectTree,withParents} from './branches.js'
import motion from './motion.js'
import {feedback} from './feedback.js'
import {activityPanel} from './activity.js'
import {marker,profiles,pickProfile,labelChange,context,fileStep,pageRows,syncChange} from './movement.js'
'use strict'
const $ = s => document.querySelector(s)
const dialog = $('#dialog')
feedback()
const labels={home:'本地中枢',accounts:'账号管理',sessions:'项目会话',memory:'记忆库',sync:'同步中心'}
const icons={home:'box',accounts:'users',sessions:'folders',memory:'library',sync:'refresh-cw'}
const vendors={claude:'Claude',codex:'Codex'}
const esc = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icon = n => '<svg class="ico" aria-hidden="true"><use href="/icons.svg#'+n+'"/></svg>'
const logo = (k,size='') => '<span class="logo '+k+' '+size+'"><img src="/'+k+'.svg" alt="'+vendors[k]+'"></span>'
const button = (action,title,symbol='',cls='btn',id='') => '<button class="'+cls+'" data-action="'+action+'" data-id="'+esc(id)+'">'+(symbol?icon(symbol):'')+esc(title)+'</button>'
const ib = (a,i,h,id='') => '<button class="icon-btn" data-action="'+a+'" data-id="'+esc(id)+'" title="'+esc(h)+'" aria-label="'+esc(h)+'">'+icon(i)+'</button>'
const empty = msg => '<div class="empty">'+icon('folder-open')+esc(msg)+'</div>'
const spinner = '<div class="empty"><div class="spinner"></div>正在读取…</div>'
const date = ts=>new Date(ts*1000)
const timestamp=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
const monthDay=new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric'})
const fullTime=ts=>Number.isFinite(Number(ts))?timestamp.format(date(ts)):''

const ago = ts => {
  const diff = Math.floor((Date.now()/1000-ts)/60)
  if(diff<1)return '刚刚'
  if(diff<60)return diff+' 分钟前'
  if(diff<1440)return Math.floor(diff/60)+' 小时前'
  return Number.isFinite(Number(ts))?monthDay.format(date(ts)):''
}
const hit = (q,...values)=>!q||values.join(' ').toLowerCase().includes(q.trim().toLowerCase())
const dayKey=t=>t.getFullYear()+'-'+(t.getMonth()+1)+'-'+t.getDate()
let day='',view='recent',scope=''
let state,page='home',filter='all',project='',query='',limit=45,timer,revision=0,loading=false
const account=id=>state.accounts.find(a=>a.id===id)
const chat=id=>state.chats.find(c=>c.id===id)
const note=id=>state.notes.find(n=>n.id===id)
const projectName=id=>state.workspaces?.[id]?.name||state.projects[id]?.name||'全局记忆'
const projectOf=c=>state.workspaces?.[c.workspace]?c.workspace:c.project
function sessionProjects(){
  const table={...state.projects}
  for(const p of Object.values(state.workspaces||{})){
    table[p.id]={...p,path:projectTitle(p),updated:0,count:0}
  }
  for(const c of state.chats){
    const p=table[c.workspace]
    if(p){p.count++;p.updated=Math.max(p.updated,c.updated)}
  }
  return table
}

const tasks=activityPanel({dialog,modal,button,icon,esc,notify})

let readEpoch=0
async function request(op,params={}){
  const rev=revision
  try{return await readState(await post({op,...params}))}
  catch(err){err.view=rev;err.op=op;throw err}
}
function showError(err){
  const stale=err.view!=null&&err.view!==revision
  if(stale&&['read','note','context','journal','preview','codexPreview','projectPreview'].includes(err.op))return
  if(!stale&&dialog.open&&dialog.querySelector('.dlgbody .spinner'))closeDialog()
  notify(err.message,true)
}
function hideNotice(){
  clearTimeout(timer)
  const box=$('#toast')
  box.className=''
  if(dialog.contains(box))document.body.append(box)
}
function notify(msg,error=false){
  clearTimeout(timer)
  const box=$('#toast')
  if(dialog.open)dialog.insertBefore(box,dialog.querySelector('.dlgbody'))
  else if(box.parentElement!==document.body)document.body.append(box)
  box.className=error?'show error':'show'
  box.setAttribute('role',error?'alert':'status')
  box.textContent=msg
  timer=setTimeout(hideNotice,error?6800:3200)
}
function closeDialog(){
  quick.reset()
  revision++
  hideNotice()
  dialog.close()
  tasks.render()
}
function modal(title,body,foot='',wide=false){
  quick.reset()
  revision++
  hideNotice()
  dialog.className=wide?'wide':''
  dialog.innerHTML='<div class="dlghead"><h2 id="modalTitle" class="grow cut" title="'+esc(title)+'">'+esc(title)+'</h2>'+ib('close','x','关闭')+'</div><div class="dlgbody">'+body+'</div><div class="dlgfoot">'+foot+'</div>'
  if(!dialog.open)dialog.showModal()
  else if(!dialog.contains(document.activeElement))dialog.querySelector('[data-action=close]').focus({preventScroll:true})
  $('.dlgbody').scrollTop=0
  return revision
}
function tabs(choices,value,action){
  return '<div class="tabs">'+Object.entries(choices).map(([k,v])=>button(action,v,'',k===value?'on':'',k)).join('')+'</div>'
}
function toggle(){
  return '<button role="switch" aria-label="Claude 启动前同步" aria-checked="'+state.sync+'" class="toggle '+(state.sync?'on':'')+'" data-action="auto"></button>'
}
const serial=n=>String(n).padStart(2,'0')
const visible=()=>state.accounts.filter(a=>!a.hidden)
let selected=sessionStorage.getItem('channel')
const active=()=>visible().find(a=>a.id===selected)||visible()[0]
const glyph=a=>'<img class="glyph" src="/'+(a.kind==='codex'?'codex-glyph':'claude')+'.svg" alt="'+vendors[a.kind]+'">'
function cxAccounts(){return visible().filter(a=>a.kind==='codex')}
function savedPairs(){
  const list=cxAccounts()
  return list.flatMap(to=>list.filter(from=>from!==to&&state.codexAuto?.[to.id]?.includes(from.id)).map(from=>({from,to})))
}
function cxMaster(){
  const pairs=savedPairs()
  const on=state.codexAutoEnabled!==false&&pairs.length>0
  const desc=pairs.map(({from,to})=>from.label+' → '+to.label).join('、')
  const note=desc?(on?'已开启 · ':'已暂停 · ')+desc:'选择来源和目标账号'
  return '<button role="switch" aria-label="Codex 启动前同步" aria-checked="'+on+'" title="'+esc(note)+'" class="toggle '+(on?'on':'')+'" data-action="cxMaster"></button>'
}
function cxStartupDialog(){
  const pairs=savedPairs(),list=cxAccounts()
  const info='<p class="desc">启动前只更新先前同步过的会话。首次导入、撤销后重新导入或添加新会话，请用「按项目同步」。</p>'
  if(pairs.length){
    const routes=pairs.map(({from,to},i)=>'<div class="startupRoute"><span class="cut" title="'+esc(from.label)+'">'+esc(from.label)+'</span><b>→</b><span class="cut" title="'+esc(to.label)+'">'+esc(to.label)+'</span></div>'+button('cxProjectRoute','按项目同步','folders','link',String(i))).join('')
    const paused=state.codexAutoEnabled===false
    return modal('Codex 启动前同步','<div class="stack"><strong>'+(paused?'已暂停，恢复后使用以下方向':'已开启以下同步方向')+'</strong><div>'+routes+'</div>'+info+'</div>',
        button('cxManage','管理方向','sliders-horizontal')+button('close','返回')+(paused?button('cxResume','恢复同步','check','btn primary'):''))
  }
  if(list.length<2)return modal('Codex 启动前同步','<p>需要两个可见的 Codex 账号，分别作为来源和目标。</p>'+info,
    button('nav','管理账号','users','btn','accounts')+button('newCx','添加 Codex 账号','plus','btn primary'))
  const inSync=page==='sync'&&syncMode==='object'&&cxRoute()
  const selectedAccount=page==='accounts'?account(picked):active()
  const to=(inSync&&account(toId))||(list.includes(selectedAccount)&&selectedAccount)||list[1]
  const from=(inSync&&account(fromId))||list.find(a=>a!==to)
  const options=p=>list.map(a=>'<option value="'+esc(a.id)+'" '+(a===p?'selected':'')+'>'+esc(a.label)+'</option>').join('')
  modal('Codex 启动前同步','<div class="stack"><div class="startupRoute"><label>来源账号<select id="autoFrom">'+options(from)+'</select></label>'+ib('cxReverse','move-horizontal','交换同步方向')+'<label>启动此账号时更新<select id="autoTo">'+options(to)+'</select></label></div>'+info+'</div>',
    button('close','取消')+button('cxFirst','确认开启','check','btn primary'))
}

async function saveMaster(on){
  const rev=revision
  const inSettings=dialog.open&&!!dialog.querySelector('[data-action=journal]')
  await request('codexAutoEnabled',{value:on})
  if(revision===rev&&dialog.open&&!inSettings)closeDialog()
  await load()
  if(revision===rev&&inSettings){
    const old=dialog.querySelector('[data-action=cxMaster]')
    const focus=old===document.activeElement
    old.outerHTML=cxMaster()
    if(focus)dialog.querySelector('[data-action=cxMaster]').focus({preventScroll:true})
  }
  if(!dialog.open||revision===rev)notify(on?'已恢复 Codex 启动前同步':'已暂停 Codex 启动前同步，方向已保留')
}
function editDirections(){
  const pair=savedPairs()[0]
  if(pair){fromId=pair.from.id;toId=pair.to.id}
  go('sync','','codex')
}

let footerMarkup
const nav=$('#nav')
// Move only the small mark below the type. The menu's hit targets stay put.
function fitNav(travel=false){
  const current=nav.querySelector('.on')
  if(!current)return
  const x=current.offsetLeft,w=current.offsetWidth,width=nav.clientWidth
  if(!width)return
  // All five buttons sit on a single shallow parabola. Motion follows its
  // actual arc, including jumps across multiple tabs and reversed clicks.
  const half=width/2,rise=Math.min(13,width*.016)
  const edge=nav.clientHeight/2+current.offsetHeight*.36+.68*rise
  const mark=current.querySelector('span').offsetWidth*.76+8
  const items=Array.from(nav.children,b=>[b,b.offsetLeft,b.offsetWidth])
  if(!travel)nav.classList.remove('travelling')
  nav.style.setProperty('--span',Math.round(mark)+'px')
  nav.style.setProperty('--course','path("M0 '+edge+' Q'+half+' '+(edge-2*rise)+' '+width+' '+edge+'")')
  nav.style.setProperty('--station',(x+w/2)/width*100+'%')
  for(const [b,left,size] of items){
    const t=(left+.5*size-half)/half
    b.style.setProperty('--lift',(t*t-.32)*rise+'px')
  }
}
new ResizeObserver(()=>fitNav()).observe(nav)
function shell(){
  document.body.dataset.page=page
  const alert=$('.indexAlert'),n=state.issues.length
  alert.hidden=!n
  if(n){
    const msg='索引不完整，查看 '+n+' 项读取问题'
    alert.title=msg
    alert.setAttribute('aria-label',msg)
    const count=n>99?'99+':String(n)
    if(alert.lastChild.textContent!==count)alert.lastChild.textContent=count
  }
  const names={home:'中枢',accounts:'账号管理',sessions:'项目会话',memory:'记忆库',sync:'同步'}
  if(!nav.children.length){
    nav.innerHTML=Object.keys(labels).map(k=>
      '<button class="navitem" data-action="nav" data-id="'+k+'">'+icon(icons[k])+'<span>'+names[k]+'</span></button>').join('')
  }
  const previous=nav.querySelector('.on')
  if(previous?.dataset.id!==page){
    nav.classList.toggle('travelling',!!previous)
    for(const b of nav.children){
      const selected=b.dataset.id===page
      b.classList.toggle('on',selected)
      if(selected)b.setAttribute('aria-current','page')
      else b.removeAttribute('aria-current')
    }
    // Batch first-layout reads until all three surfaces have their content.
    // Later navigation still moves the underline in the click frame.
    if(!previous&&document.body.classList.contains('starting'))requestAnimationFrame(()=>fitNav())
    else fitNav(!!previous)
    if(previous===document.activeElement)nav.querySelector('.on').focus({preventScroll:true})
  }
  const floor='<div class="footActions">'+button('overview','最近会话','history','footLink')+
    button('nav','全部会话','arrow-up-right','footLink','sessions')+'</div>'+
    '<div class="auto-status"><span class="autoTitle">启动前同步</span><div class="autoPair"><span>Claude</span>'+toggle()+'</div>'+
    '<div class="autoPair"><button class="cxLabel" data-action="cxDetails" aria-label="Codex 启动前同步方向" title="查看或管理同步方向">Codex</button>'+cxMaster()+'</div></div>'
  if(footerMarkup!==floor){$('#footer').innerHTML=floor;footerMarkup=floor}
}
function overview(){
  const stats=[['accounts','users','账号',visible().length],['running','monitor','运行中',visible().filter(a=>a.running).length],['sessions','folders','项目',Object.keys(state.projects).length],['chats','messages-square','会话',state.chats.length],['memory','brain','记忆',state.notes.length]]
  modal('中枢总览','<section class="strip">'+strip()+'</section>','<div class="totals">'+stats.map(([id,i,name,n])=>'<button data-action="stat" data-id="'+id+'">'+icon(i)+name+' <b>'+n+'</b></button>').join('')+'</div>',true)
}

// Keep only view state in this window. A direct project, account, or "all"
// shortcut always supplies its own scope. No selection for a write is saved.
const visits=new Map()
function scrollState(){
  return ['#main','.treeScroll','.list','.projectlist','.documents','.channels'].flatMap(selector=>{
    const el=$(selector)
    return el&&(el.scrollLeft||el.scrollTop)?[[selector,el.scrollLeft,el.scrollTop]]:[]
  })
}
function returnScroll(list){
  for(const [selector,x,y] of list)$(selector)?.scrollTo({left:x,top:y,behavior:'instant'})
}
function remember(){
  const entry={scroll:scrollState(),query,filter,project,scope,limit,day}
  if(page==='memory')Object.assign(entry,{trail:trail.map(step=>({...step})),directoryPage,fileId,flatten})
  if(page==='accounts')entry.picked=picked
  if(page==='sync')Object.assign(entry,{syncMode,fromId,toId,channel:active()?.id})
  visits.set(page,entry)
}
function visit(name){
  if(name===page)return
  const previous=visits.get(name)
  if(!previous)return go(name)
  const {project:id,scope:aid,filter:kind,day:dateFilter}=previous
  if(id&&id!=='global'&&!state.workspaces?.[id]&&!state.projects[id])return go(name)
  if(aid&&!account(aid))return go(name)
  if(name==='sync'&&(previous.channel!==active()?.id||
    (previous.syncMode==='object'&&[previous.fromId,previous.toId].some(id=>id&&!visible().some(a=>a.id===id)))))
    return go(name)
  go(name,id,kind,aid,dateFilter,previous)
}
function go(name,pid='',kind='all',aid='',dateFilter='',last){
  if(dialog.open)closeDialog()
  if(page!==name){
    remember()
    motion.leave($('#main'))
    if(page==='sessions')connectTree()
  }
  if(name==='accounts')picked=last?.picked||active()?.id
  if(name==='memory'){
    resetTrail(!!pid)
    if(last)({trail,directoryPage,fileId,flatten}=last)
  }
  page=name;scope=aid;project=pid;filter=kind;limit=last?.limit||45;query=last?.query||'';day=dateFilter
  if(page==='sync'){
    if(last)({syncMode,fromId,toId}=last)
    else{
      syncMode=vendors[kind]||kind==='object'?'object':'unified'
      if(kind==='object')setPair(active()?.id)
      if(syncMode==='unified'&&!selectedMembers.size&&active())selectedMembers.add(active().id)
    }
  }
  render(true)
  window.scrollTo(0,0);$('#main').scrollTop=0
  if(last)returnScroll(last.scroll)
}
function identity(a){
  if(!a.logged)return a.kind==='claude'?'待登录':'未检测到登录文件'
  return a.duplicate?'登录重复':a.kind==='claude'?a.identity:a.main?'本机默认':a.identity
}
function activityChart(){
  const days=Array.from({length:7},(_,i)=>{
    let d=new Date();d.setDate(d.getDate()-6+i)
    const counts={claude:0,codex:0}
    for(const c of state.chats)if(dayKey(date(c.updated))===dayKey(d))counts[c.kind]++
    return {d,...counts}
  })
  const step=Math.max(1,Math.ceil(Math.max(...days.map(d=>d.claude+d.codex))/4))
  return '<section class="panel graph"><div class="panel-head"><h2>会话活动</h2><small title="按每条会话的最后更新时间统计">近 7 天</small></div><div class="legend"><span><i class="key claude"></i>Claude</span><span><i class="key"></i>Codex</span></div><div class="plot">'+
    [0,1,2,3,4].map(i=>'<div class="guide" style="bottom:'+i*25+'%"><span>'+step*i+'</span></div>').join('')+
    days.map(({d,claude,codex})=>'<button data-action="day" data-id="'+dayKey(d)+'" class="bar" aria-label="'+dayKey(d)+' 更新的会话 '+(claude+codex)+' 条">'+
      (codex?'<i style="height:'+codex*25/step+'%"></i>':'')+(claude?'<i class="claude" style="height:'+claude*25/step+'%"></i>':'')+
      '<span>'+(d.getMonth()+1)+'/'+d.getDate()+'</span><div class="tip">Claude '+claude+' · Codex '+codex+'</div></button>').join('')+'</div></section>'
}
function rail(){
  const a=active(),pool=visible()
  const routes=savedPairs()
  const shortcut=routes.length===1?'<button class="projectShortcut" data-action="cxProjectRoute" data-id="0">'+icon('folders')+'<b>按项目同步</b><span class="cut">'+esc(routes[0].from.label+' → '+routes[0].to.label)+'</span>'+icon('arrow-up-right')+'</button>':''
  return '<button class="mergeEntry"  data-action="unify" title="合并所选 Claude 和 Codex 账号的项目与会话"><svg viewBox="0 0 36 34" aria-hidden="true"><path d="M1 4h10l10 10h13v6H19L9 10H1zM1 14h9l6 6H1zM1 24h9l5-5 4 4-7 7H1z"/><path d="M27 8h3l6 9-6 9h-3l5-9z"/></svg><b>统一账号</b><span>UNIFY</span>'+icon('arrow-up-right')+'</button>'+
    shortcut+'<div class="rail-head"><b>切换账号</b><span>'+serial(pool.filter(p=>p.running).length)+' 运行中</span>'+ib('add','plus','添加账号')+'</div><div class="channels">'+
    pool.map((p,i)=>'<button class="channel '+(a===p?'chosen':'')+'" data-action="choose" data-id="'+esc(p.id)+'" aria-pressed="'+(a===p)+'" title="'+esc(p.label)+' · '+(p.running?'运行中':'未打开')+'">'+
      '<em>'+serial(i+1)+'</em>'+glyph(p)+'<span class="ch-name cut"><span class="cut">'+esc(p.label)+'</span><small>'+vendors[p.kind]+'</small></span><i class="dot '+(p.running?'online':'')+'"></i>'+icon('chevron-right')+'</button>').join('')+'</div>'+
    '<div class="rail-bottom">'+button('launch','全部打开','panels-top-left','plain','all')+button('nav','管理账号','sliders-horizontal','plain','accounts')+'</div>'
}
function activePanel(){
  const a=active(),n=serial(visible().indexOf(a)+1)
  return '<div class="caption"><i></i> ACCOUNT &nbsp; / &nbsp; '+n+'</div>'+
    '<h1>'+vendors[a.kind]+'</h1>'+
    '<div class="current"><strong class="cut" title="'+esc(a.label)+'">'+esc(a.label)+'</strong>'+ib('rename','pencil','修改账号名',a.id)+'</div>'+
    '<div class="spec">'+status(a)+'<span></span>'+button('accountSessions',a.count.toLocaleString()+' 条会话','messages-square','plain',a.id)+'</div>'+
    '<div class="active-actions"><button class="activate" data-action="launch" data-id="'+esc(a.id)+'"><b>'+(a.running?'切换窗口':'打开窗口')+'</b>'+icon(a.running?'arrow-up-right':'play')+'</button>'+ib('account','ellipsis','账号详情',a.id)+'</div>'+
    '<div class="shortcuts">'+button('toSync','同步会话','refresh-cw','plain')+
    (a.running?button('restart','重启','rotate-ccw','plain windowBtn',a.id)+button('closeWindow','关闭窗口','power','plain windowBtn',a.id):'')+'</div>'
}
function strip(){
  return '<div class="strip-head"><div class="row">'+button('view','最近会话','',view==='recent'?'picked':'','recent')+button('view','会话活动','',view==='activity'?'picked':'','activity')+'</div><button class="more" data-action="nav" data-id="sessions">全部会话 '+icon('arrow-up-right')+'</button></div>'+
    (view==='activity'?activityChart():'<div class="strip-items">'+(state.chats.slice(0,3).map(c=>'<button class="recent-item" data-action="chat" data-id="'+c.id+'" title="'+esc(c.title)+'">'+logo(c.kind,'sm')+'<span class="grow cut"><b class="cut">'+esc(c.title)+'</b><small class="row">'+icon('folder')+'<span class="cut">'+esc(projectName(projectOf(c)))+'</span><i></i>'+ago(c.updated)+'</small></span>'+icon('chevron-right')+'</button>').join('')||empty('还没有会话'))+'</div>')
}
function caption(){
  const item=active()
  return serial(visible().indexOf(item)+1)+'  /  '+item.kind.toUpperCase()
}
function home(){
  if(!active())return '<div class="empty startHere"><h1>添加或恢复账号</h1><p>选择可见的 Claude 或 Codex 账号后，就能在这里切换。</p><div class="row">'+button('add','添加账号','plus','btn primary')+(state.accounts.length?button('nav','管理账号','users','btn','accounts'):'')+'</div></div>'
  const layers=[['profile','账号详情','users'],['sessions','项目会话','messages-square'],['memory','记忆库','library']]
  return '<section class="deck"><div class="active">'+activePanel()+'</div>'+
   '<div id="stage"><div id="handle" aria-hidden="true"></div>'+
   '<div class="fallback" data-caption="'+caption()+'" aria-hidden="true">'+glyph(active())+'</div>'+
   '<div class="layer-links">'+layers.map(([id,label,i])=>button('layer',label,i,'pin',id)).join('')+'</div>'+
   '<div class="module-tools"><button class="plain" data-action="reset" title="拖动环绕 · 滚轮缩放 · 双击复位" aria-label="重置视角">'+icon('rotate-3d')+'</button>'+button('expand','分层查看','layers','plain')+'</div></div>'+
   '<section class="rail">'+rail()+'</section></section>'
}
function choose(id){
  if(!id||!account(id)||account(id).hidden||page!=='home'||active().id===id)return
  const dir=Math.sign(visible().indexOf(account(id))-visible().indexOf(active()))
  sessionStorage.setItem('channel',selected=id)
  const cursor=marker('.channel.chosen',true)
  motion.leave($('.active'))
  $('.active').innerHTML=activePanel()
  $('.fallback').innerHTML=glyph(active())
  $('.fallback').dataset.caption=caption()
  labelChange($('.active'),dir)
  for(const el of document.querySelectorAll('.channel')){
    el.classList.toggle('chosen',el.dataset.id===id)
    el.setAttribute('aria-pressed',String(el.dataset.id===id))
  }
  revealChoice()
  cursor()
  updateSpace(dir)

}
function revealChoice(){
  const item=$('.chosen'),box=$('.channels')
  if(!item)return
  if(item.offsetTop<box.scrollTop||item.offsetTop+item.offsetHeight>box.scrollTop+box.clientHeight)
    box.scrollTop=item.offsetTop-(box.clientHeight-item.offsetHeight)/2
}

function cycle(step){
  const list=visible()
  choose(list[(list.indexOf(active())+step+list.length)%list.length]?.id)
}
function status(a){
  return '<span class="badge '+(a.running?'good':'')+'"><i class="dot '+(a.running?'online':'')+'"></i>'+(a.running?'运行中':'未打开')+'</span>'
}
let picked=''
function manager(){
  const hidden=state.accounts.filter(a=>a.hidden)
  const tabsList={all:'全部',claude:'Claude',codex:'Codex',running:'运行中'}
  if(hidden.length||filter==='hidden')tabsList.hidden='已隐藏 '+hidden.length
  const stats=state.memoryStats
  const batch=filter!=='hidden'
  return '<div class="section-title"><h1>账号管理</h1><div class="actions">'+(batch&&filter!=='running'?button('openFiltered','全部打开','panels-top-left','btn'):'')+button('add','添加账号','plus','btn primary')+'</div></div>'+
    '<div class="filters">'+tabs(tabsList,filter,'filter')+searchField('query','查找账号、标识或目录',query)+(batch?button('batchClose','批量关闭','power'):'')+'</div><div id="mend"></div><div id="list"></div>'+
    (stats&&filter!=='codex'?'<div class="memStats">'+button('folder','Claude 共享记忆','folder','link','sharedMemory')+'<small>'+stats.projects+' 个项目 · '+stats.files+' 份文件</small></div>':'')
}

function pickedTools(a){
  if(!a||a.hidden||filter==='hidden')return ''
  const act=(op,title,i,cls='link')=>button(op,title,i,cls,a.id)
  const codex=a.kind==='codex'
  return '<div class="mend"><button class="pickedTitle" data-action="rename" data-id="'+esc(a.id)+'" title="修改名称 · '+esc(a.label)+'"><strong class="cut">'+esc(a.label)+'</strong>'+icon('pencil')+'</button>'+
    '<div class="row">'+(codex?act('accountProjects','按项目同步','folders','btn primary'):act('accountProjects','对象同步','folders','btn primary'))+
    act('syncPreview',codex?'选会话':'预览同步','list')+act('fastSync',codex?'同步全部':'合并全部 Claude','refresh-cw','link')+
    act('syncUndo','撤销上次同步','undo-2')+ib('folder','folder-open','备份目录',codex?'codexBackups':'backups')+'</div></div>'
}
function matchingAccounts(){
  return state.accounts.filter(a=>(filter==='hidden'?a.hidden:!a.hidden&&(filter==='all'||filter===a.kind||filter==='running'&&a.running))&&hit(query,a.label,a.kind,a.identity,a.folder))
}
function drawAccounts(){
  const items=matchingAccounts()
  const open=$('[data-action=openFiltered]'),close=$('[data-action=batchClose]')
  if(open){
    open.disabled=!items.length
    open.innerHTML=icon('panels-top-left')+(query.trim()||filter!=='all'?'打开 '+items.length+' 个':'全部打开')
    open.title=items.length?'打开当前筛选的 '+items.length+' 个账号':'没有可打开的账号'
  }
  if(close)close.disabled=!items.some(a=>a.running)
  if(!items.some(a=>a.id===picked))picked=(items.find(a=>a.id===active()?.id)||items[0])?.id
  $('#list').innerHTML=items.length?'<div class="cards">'+items.map((a,i)=>{

    const id=esc(a.id),title=esc(a.label)
    const attention=(!a.logged||a.duplicate)?'<span class="attention">'+esc(identity(a))+'</span>':''
    return '<article class="card profile '+(picked===a.id?'here':'')+'" data-kind="'+a.kind+'" data-profile="'+id+'" data-action="account" data-id="'+id+'">'+
      '<div class="row">'+logo(a.kind)+'<button class="profileName grow" data-action="pick" data-id="'+id+'" aria-pressed="'+(picked===a.id)+'" title="'+title+(a.hidden?'':' · 单击选择，双击打开')+'"><b class="cut">'+title+'</b><span class="provider">'+vendors[a.kind]+status(a)+'</span></button>'+
      '<div class="row profileTools">'+ib('folder','folder-open','打开目录 · '+a.folder,a.id)+ib('account','ellipsis','管理 '+a.label,a.id)+'</div></div>'+attention+
      '<div class="between card-foot">'+button('accountSessions',a.count+' 条会话','messages-square','link count',a.id)+
(a.hidden?button('restore','恢复','undo-2','link',a.id):'<div class="row">'+
      (a.running?ib('restart','rotate-ccw','重启窗口',a.id)+ib('closeWindow','power','关闭窗口',a.id):'')+
      button('launch',a.running?'切换窗口':'打开窗口','arrow-up-right','link',a.id)+'</div>')+'</div></article>'
  }).join('')+'</div>':empty('没有匹配的账号')
  $('#mend').innerHTML=pickedTools(account(picked))
}
function pick(id){
  if(id===picked)return
  picked=id
  for(const el of document.querySelectorAll('.profile')){
    el.classList.toggle('here',el.dataset.profile===id)
    el.querySelector('.profileName').setAttribute('aria-pressed',String(el.dataset.profile===id))
  }
  $('#mend').innerHTML=pickedTools(account(id))
  pickProfile()
  updateSpace()
}

function syncFor(id,mode){
  const a=account(id)
  if(!a||a.hidden)return notify('请先选择可见账号')
  if(a.kind==='claude'){
    setPair(id)
    go('sync','','claude')
    if(mode==='projects')return
    return mode==='preview'?runSync('preview'):mode==='undo'?handlers.undoAsk():handlers.clAsk()
  }
  // Undo always belongs to the selected target, even if its source has since been hidden.
  if(mode==='undo')return previewCodex(true,false,id)
  setPair(id)
  go('sync','','codex')
  if(!toId)return notify('需要至少两个可用账号')
  if(!cxRoute())return openUnion('pair',false,false,true)
  if(mode==='projects')return openUnion('pair',false,false,true)
  return previewCodex(false,mode==='all')
}
function autoCodex(){
  const on=state.codexAuto?.[toId]?.includes(fromId)||false
  const paused=state.codexAutoEnabled===false&&savedPairs().length>0
  return '<div class="between autoCx"><b>启动前更新</b><button role="switch" aria-label="本方向启动前更新已同步的会话" aria-checked="'+on+'" class="toggle '+(on?'on':'')+'" data-action="autoCX"></button></div>'+
    '<p>启动目标账号时，只更新本方向已同步的会话。'+(paused?button('cxDetails','总开关已暂停','power','link'):'')+'</p>'
}
async function changeAuto(value,source=fromId,target=toId){
  if(!source||!target||source===target)throw Error('请选择两个不同的 Codex 账号')
  const rev=revision
  await request('codexAuto',{source,target,value})
  if(revision===rev&&dialog.open)closeDialog()
  await load()
  notify(!value?'已关闭本方向的启动前更新':state.codexAutoEnabled===false?'已保存此方向，Codex 启动前同步仍暂停':'已开启 Codex 启动前同步 · '+account(source).label+' → '+account(target).label)
}
document.addEventListener('dblclick',e=>{
  const b=e.target.closest('.profileName')
  if(b&&!account(b.dataset.id).hidden)launch(b.dataset.id).catch(e=>notify(e.message,true))
})

function accountInfo(id){
  const a=account(id)
  const info=a.kind==='claude'?(a.logged?'本地登录标识 '+a.identity+(a.duplicate?' · 与其他窗口重复':''):'还未登录'):(a.logged?'存在本地登录文件，登录有效性以应用为准。':'未检测到登录文件')
  const act=(op,name,ico)=>button(op,name,ico,'menuitem',id)
  modal(vendors[a.kind]+' · 账号详情','<div class="stack"><div class="between"><div class="row accountIdentity">'+logo(a.kind)+'<div><h3>'+esc(a.label)+'</h3>'+status(a)+'</div>'+'</div>'+button('accountSessions',a.count+' 条会话','messages-square','link',id)+'</div>'+
    '<div class="info">'+esc(info)+'<br>窗口目录 · '+esc(a.folder)+'<br>工作目录 · '+esc(a.home)+'</div>'+
    '<div class="manageActions">'+act('rename','修改名称','pencil')+act('folder','打开目录','folder-open')+(!a.running&&!a.hidden?act('launchOnce','跳过同步打开','arrow-up-right'):'')+
(a.hidden?act('restore','恢复显示','undo-2'):act('up','向前移','chevron-left')+act('down','向后移','chevron-right')+act('first','移到首位','chevrons-right')+act('hide','隐藏账号','archive'))+'</div></div>',
    a.hidden?button('close','返回'):(a.running?button('closeWindow','关闭窗口','power','btn',id)+button('restart','重启','rotate-ccw','btn',id):'')+button('launch',a.running?'切换窗口':'打开窗口','arrow-up-right','btn primary',id))
}
async function arrange(action,id){
  const rev=revision
  await request('arrange',{action,id})
  if(revision===rev&&dialog.open)closeDialog()
  if(page==='accounts'&&filter==='hidden'&&action==='restore')filter='all'
  await load()
  if(['up','down','first'].includes(action))notify('账号顺序已更新')
}
function askWindow(op,id){
  const batch=op==='batchClose',restart=op==='restart'
  const items=batch?matchingAccounts().filter(a=>a.running&&!a.hidden):[account(id)]
  if(!items.length)return notify('没有运行中的窗口')
  modal(restart?'重启应用':batch?'批量关闭':'关闭窗口','<div class="stack"><p>请先保存工作。'+(batch?'只处理勾选的账号。':'')+'退出应用会关闭该账号的所有窗口和后台实例，保留登录和历史。</p><div class="checklist">'+
    items.map(a=>'<label class="check"><input type="checkbox" class="closeChoice" value="'+esc(a.id)+'" '+(batch?'':'checked disabled')+'>'+glyph(a)+' '+vendors[a.kind]+' · '+esc(a.label)+'</label>').join('')+
    '</div><small>'+(restart?'确认原进程退出、目录释放后，按当前同步设置重新打开。':'「仅关窗口」可能让应用继续在后台运行。需要同步或释放账号时，请选「完全退出」。')+'</small></div>',
    button('close','取消')+(restart?'':button('windowOnly','仅关窗口'))+
    button('confirmWindow',restart?'确认重启':'完全退出','power','btn primary',restart?op:'closeWindow'))
  if(batch)updateCloseChoice()
}
function updateCloseChoice(){
  const n=dialog.querySelectorAll('.closeChoice:checked').length
  for(const b of dialog.querySelectorAll('[data-action=confirmWindow],[data-action=windowOnly]'))b.disabled=n===0
}
function confirmWindow(op){
  const items=[...dialog.querySelectorAll('.closeChoice:checked')].map(e=>account(e.value))
  if(!items.length)throw Error('请勾选要关闭的窗口')
  return runWindows(op,items,[])
}

function runWindows(op,items,lines,reviews=new Map(),failures=0){
  const title=op==='restart'?'正在重启':op==='windowOnly'?'正在关闭窗口':'正在退出应用'
  return tasks.run(title,async job=>{
    const pending=[]
    for(const [i,a] of items.entries()){
      const label=vendors[a.kind]+' · '+a.label
      job.update(label,i,items.length)
      try{
        const result=await request(op,{id:a.id,allowInterrupt:reviews.has(a.id),review:reviews.get(a.id)})
        if(result.confirm){pending.push({a,label,msg:result.details,review:result.review});continue}
        if(result.warning)failures++
        lines.push(label+'　'+result.details)
      }catch(e){lines.push(label+'　'+e.message);failures++}
    }
    job.update('正在刷新窗口状态…',items.length,items.length)
    try{await load(true)}catch(e){lines.push('刷新状态失败 · '+e.message);failures++}
    const results=lines.length?'<pre>'+esc(lines.join('\n\n'))+'</pre>':''
    if(pending.length){
      const restart=op==='restart'
      return {title:'请确认任务状态',warning:true,show:()=>{
        modal('请确认任务状态',results+'<div class="stack"><div class="notice">下面的账号尚未退出。继续操作可能中断任务和当前对话。建议先等任务结束。</div>'+
          pending.map(({label,msg})=>'<div><b>'+esc(label)+'</b><p class="desc">'+esc(msg)+'</p></div>').join('')+'</div>',
          button('close','取消')+'<button class="btn" id="interruptConfirm">'+(restart?'仍要重启':op==='windowOnly'?'仍要关窗':'仍要退出')+'</button>')
        const reviews=new Map(pending.map(x=>[x.a.id,x.review]))
        $('#interruptConfirm').onclick=()=>runWindows(op,pending.map(x=>x.a),lines,reviews,failures).catch(e=>notify(e.message,true))
      }}
    }
    const heading=failures?(lines.length>1?'部分窗口未完成':'窗口操作未完成'):'窗口操作结果'
    return {title:heading,warning:!!failures,show:()=>modal(heading,results,button('close','完成','','btn primary'))}
  })
}
function sessionRow(c,inSearch){
  const root=state.workspaces?.[c.workspace]
  const p=root?{name:root.name,path:projectTitle(root)}:state.projects[c.project]
  const warning=c.missing?'<small class="badge warn">仅索引</small> ':''
  return '<button class="chatrow" data-action="chat" data-id="'+c.id+'">'+(inSearch===true?marksFor(c.kind):logo(c.kind,'sm'))+'<span class="title cut" title="'+esc(c.title)+'">'+warning+esc(c.title)+'<small class="origin cut">'+esc(c.kind==='codex'?'Codex · '+account(c.account).label:'Claude Code · 共享记录')+'</small></span><span class="row muted" title="'+esc(p.path)+'">'+icon('folder')+'<span class="cut">'+esc(p.name)+'</span></span><time title="'+fullTime(c.updated)+'">'+ago(c.updated)+'</time>'+icon('chevron-right')+'</button>'
}

function searchField(id,ph,value=''){
  const label=page==='memory'&&id==='query'?'搜索当前目录及子目录中的文件、技能或项目':ph
  return '<div class="field">'+icon('search')+'<input autocomplete="off" type="search" id="'+id+'" aria-label="'+esc(label)+'" title="'+esc(label)+'" placeholder="'+esc(ph)+'" value="'+esc(value)+'"></div>'
}
const marksFor=k=>'<svg class="vendorMark" role="img" aria-label="'+(k==='codex'?'GPT · Codex':'Claude')+'" viewBox="0 0 24 24"><use href="#symbol-'+k+'"/></svg>'
const types={all:'全部',project:'项目记忆',global:'全局记忆',default:'默认记忆',agents:'AGENTS.md',skills:'Skill 文档'}
const typeCode={project:'PROJECT',global:'GLOBAL',default:'DEFAULT',agents:'AGENTS',skills:'SKILL'}

const noteName=n=>n.skill?n.skill+(n.name.toLowerCase()==='skill.md'?'':' / '+n.name):n.name
const noteMeta=n=>[...new Set([n.project?projectName(n.project):'',n.origin,n.skill&&n.name.toLowerCase()==='skill.md'?n.name:''].filter(Boolean))].join('  ·  ')||types[category(n)]
let mode='map',fileId='',docs=[],fileIndex=0,perPage=5

function memoryScope(){
  const index=library(state)
  const group=(label,rows)=>rows.length?'<optgroup label="'+label+'">'+rows.map(p=>{
    const path=p.roots?projectTitle(p):p.path
    return '<option title="'+esc(path)+'" value="'+esc(p.id)+'" '+(project===p.id?'selected':'')+'>'+esc(p.name)+'</option>'
  }).join('')+'</optgroup>':''
  const missing=project&&project!=='global'&&!index.files(project).length
  return '<select id="scope" aria-label="记忆归属" title="按桌面项目或本地目录筛选"><option value="">不限项目</option>'+
    '<option value="global" '+(project==='global'?'selected':'')+'>仅全局</option>'+
    (missing?'<option selected value="'+esc(project)+'">'+esc(state.workspaces?.[project]?.name||state.projects[project]?.name||'已移除的项目')+'</option>':'')+
    group('桌面项目',index.desktop)+group('本地目录',index.local)+'</select>'
}
function listPage(){
  const mem=page==='memory'
  const choices={all:'全部',...vendors}
  const scopes=mem?memoryScope():''
  const accountFilter=!mem&&filter==='codex'?'<select id="source" aria-label="筛选 Codex 账号"><option value="">全部 Codex 账号</option>'+state.accounts.filter(a=>a.kind==='codex').map(a=>'<option value="'+esc(a.id)+'" '+(scope===a.id?'selected':'')+'>'+esc(a.label)+'</option>').join('')+'</select>':''
  return '<div class="section-title"><h1>'+labels[page]+'</h1></div>'+
    '<div class="filters">'+tabs(choices,filter,'filter')+accountFilter+scopes+searchField('query',mem?'搜索文件、技能或项目':'搜索会话标题或项目路径',query)+(day?button('clearDay',day,'x'):'')+'</div><div id="list"></div>'
}
function noteRow(n){
  return '<button data-action="note" data-id="'+n.id+'" class="noterow">'+marksFor(n.kind)+'<span class="grow cut"><span class="cut">'+esc(noteName(n))+'</span><small class="cut">'+esc(noteMeta(n))+'</small></span><small class="small-hide">'+types[category(n)]+'</small>'+icon('chevron-right')+'</button>'
}

function branchNode({row:r,level,parent,children}){
  const origin=r.kind==='claude'?'共享记录':(account(r.account)?.label||'Codex')
  const info=[origin,!project?projectName(projectOf(r)):''].filter(Boolean).join(' · ')
  const relation=parent?'分支':r.parent?(chat(r.parent)?'来自其他会话':'来源未收录'):''
  const title=r.title+'\n'+vendors[r.kind]+' · '+info+(parent?'\n源自「'+parent.row.title+'」':'')
  return '<button class="branchNode" data-depth="'+level+'" data-action="chat" data-id="'+esc(r.id)+'" data-parent="'+esc(parent?.row.id)+'" title="'+esc(title)+'">'+
    '<i class="port"></i>'+marksFor(r.kind)+'<span class="grow"><b class="cut">'+(r.missing?'<em>仅索引</em>':'')+esc(r.title)+'</b><span class="line">'+(relation?'<em>'+relation+'</em>':'')+'<small class="cut">'+esc(info)+'</small></span></span>'+
    '<time title="'+fullTime(r.updated)+'">'+ago(r.updated)+'</time>'+icon('chevron-right')+(children.length?'<i class="out"></i>':'')+'</button>'
}

function drawList(){
  if(page==='accounts')return drawAccounts()
  if(page==='memory')return libraryPage()
  const projects=sessionProjects()
  const pool=state.chats.filter(c=>(filter==='all'||c.kind===filter)&&(!scope||c.account===scope)&&(!day||dayKey(date(c.updated))===day)&&
    (!query||hit(query,c.title,c.kind,projects[projectOf(c)]?.path,projectName(projectOf(c)),state.projects[c.project]?.path)))
  const counts={},kinds={}
  for(const c of pool){
    const id=projectOf(c)
    counts[id]=(counts[id]||0)+1
    ;(kinds[id]??=new Set()).add(c.kind)
  }
  const groups=[{id:'',name:'全部项目',total:pool.length},
    ...Object.values(projects).filter(p=>counts[p.id]||project===p.id||(!day&&!p.count&&p.roots&&filter!=='claude'&&!scope&&hit(query,p.name,p.path))).sort((a,b)=>b.updated-a.updated)]
  const records=pool.filter(c=>!project||projectOf(c)===project)
  const chosen=projects[project]
  const mems=chosen?library(state).files(chosen.id):[]
  const mapped=mode==='map'&&records.length
  const visibleRows=mapped?(project?records:withParents(records,limit)):records.slice(0,limit)
  const tree=mapped?'<div class="treeScroll" aria-label="会话关系图"><div class="tree"></div></div>':''
  const ids=mapped?new Set(records.map(r=>r.id)):null
  const branches=ids?records.filter(r=>ids.has(r.parent)).length:0
  const perProject=mems.length?button('memProject',mems.length+' 份记忆','brain','link',project):''
  const top=$('.projectlist')?.scrollTop||0,left=$('.projectlist')?.scrollLeft||0
  const switcher='<div class="tabs switchView">'+[['map','network','关系图'],['list','list','列表']].map(([id,i,name])=>button('layout',name,i,mode===id?'on':'',id)).join('')+'</div>'
  $('#list').innerHTML='<div class="split connection"><aside class="projectlist panel">'+groups.map(p=>{
    const source=kinds[p.id]||new Set(p.roots?['codex']:state.chats.filter(r=>projectOf(r)===p.id).map(r=>r.kind))
    const pair=[...source].sort()
    const mark=!p.id?icon('layers-3'):pair.length?pair.map(marksFor).join(''):icon('layers')
    return '<button class="project '+(p.id===project?'on':'')+'" data-action="project" data-id="'+p.id+'" aria-pressed="'+(p.id===project)+'" title="'+esc(p.path||p.name)+'"><span class="marks">'+mark+'</span><span class="grow cut">'+esc(p.name)+'</span><small>'+(p.total??counts[p.id]??0)+'</small><i class="socket"></i></button>'
  }).join('')+'</aside>'+
    '<section class="list '+(mapped?'mapped':'panel')+'"><div class="listhead"><div class="between"><div class="grow"><h3 class="cut">'+esc(chosen?.name||'全部会话')+'<span class="num">'+records.length+'</span>'+(branches?'<span class="branchCount">'+branches+' 条分支</span>':'')+'</h3>'+
      (chosen?'<small class="cut" title="'+esc(chosen.path)+'">'+esc(chosen.path)+(chosen.virtual?' · 目录无法唯一匹配，记忆单独展示':'')+'</small>':'')+'</div>'+perProject+switcher+'</div></div>'+
    (tree||visibleRows.map(sessionRow).join('')||empty('没有匹配的会话'))+(visibleRows.length<records.length?button('more','加载更多 · 剩余 '+(records.length-visibleRows.length)+' 条','','btn pager'):'')+
    '</section>'+(mapped?'<svg id="wires" aria-hidden="true"></svg>':'')+'</div>'
  const rail=$('.projectlist')
  rail.scrollTop=top;rail.scrollLeft=left
  const pick=rail.querySelector('.on')
  if(!pick){connectTree();return}
  if(innerWidth<800){
    if(pick.offsetLeft<rail.scrollLeft||pick.offsetLeft+pick.offsetWidth>rail.scrollLeft+rail.clientWidth)
      rail.scrollLeft=pick.offsetLeft-rail.clientWidth/2+pick.offsetWidth/2
  }else if(pick.offsetTop<rail.scrollTop||pick.offsetTop+pick.offsetHeight>rail.scrollTop+rail.clientHeight){
    rail.scrollTop=pick.offsetTop-rail.clientHeight/2+pick.offsetHeight/2
  }
  connectTree(mapped?visibleRows:null,branchNode)
}

const pictograms={project:'layers',global:'orbit',default:'database',skills:'boxes',agents:'square-terminal'}
const hints={project:'项目规则与自动记忆',global:'跨项目通用的规则',default:'默认记忆与摘要',skills:'技能指南与参考资料',agents:'Agent 指令与覆盖规则'}
let trail=[],currentDir,entries=[],directoryPage=0,flatten=false
const directorySize=5
let usingKeys=false
document.addEventListener('pointerdown',()=>{usingKeys=false},true)
document.addEventListener('keydown',()=>{usingKeys=true},true)
function resetTrail(flat=false){
  trail=[];directoryPage=0;flatten=flat;fileId=''
}
function browse(level,focusOnReturn=true){
  if(level>trail.length&&flatten){
    query='';$('#query').value='';libraryPage(true)
    return
  }
  const old=trail[level]
  trail=trail.slice(0,level)
  if(old)directoryPage=old.parentPage
  if(!level&&!old)directoryPage=0
  fileId='';flatten=false;query='';$('#query').value=''
  libraryPage()
  if(focusOnReturn&&old){
    const selector=level?'[data-action=branch][data-id="'+old.index+'"]':'[data-action=category][data-id="'+old.id+'"]'
    if(usingKeys)$(selector)?.focus({preventScroll:true})
    if(innerWidth<800)$(selector)?.scrollIntoView({block:'nearest'})
  }
}
function ascend(){
  if(query.trim()){
    query='';$('#query').value='';libraryPage(true)
  }else if(flatten)browse(trail.length,false)
  else if(trail.length)browse(trail.length-1)
  else return false
  return true
}
function descend(child,index){
  if(!child)return
  if(!child.children)return showNote(child.id)
  trail.push({id:child.id,label:trail.length?child.name:types[child.id],parentPage:directoryPage,index})
  directoryPage=0;fileId='';flatten=false
  libraryPage()
}
function breadcrumbs(total){
  const path=[trail.length||flatten||query.trim()?'分类':'全部分类',...trail.map(v=>v.label)]
  if(flatten)path.push('文档列表')
  if(query.trim())path.push('搜索结果')
  const last=path.length-1
  const track=path.map((name,i)=>(i?icon('chevron-right'):'')+
    (i===last?'<strong aria-current="page" class="cut" title="'+esc(name)+'">'+esc(name)+'</strong>':
      '<button data-action="crumb" data-id="'+i+'" title="'+esc(name)+'"><span class="cut">'+esc(name)+'</span></button>')).join('')
  return '<div class="vaultPath">'+(last?ib('ascend','arrow-left','上一级'):'<span class="rootGlyph">'+icon('layout-grid')+'</span>')+
    '<nav aria-label="记忆库路径" class="trail">'+track+'</nav>'+
    '<small class="docCount" aria-live="polite">'+total+' 份文档</small><span class="pathRule"></span>'+
    (!flatten&&!query.trim()&&currentDir.children.size&&total?button('allDocs','平铺文档','list','textAction'):query.trim()&&total?button('ascend','清除搜索','x','textAction'):'')+'</div>'
}
function specimen(key,index){
  const item=currentDir.children.get(key)
  return '<button class="specimen" data-action="category" data-id="'+key+'" style="--order:'+index+'" aria-label="'+types[key]+'，'+item.notes.length+' 份文档">'+
    '<span class="tagIndex"><i></i>'+serial(index+1)+' <span>'+typeCode[key]+'</span></span>'+
    '<span class="artifactSlot" data-kit="'+key+'" aria-hidden="true">'+icon(pictograms[key])+'</span>'+
    '<span class="specLabel"><span><b>'+types[key]+'</b>'+icon('arrow-up-right')+'</span>'+
    '<span><small>'+hints[key]+'</small><strong>'+serial(item.notes.length)+'</strong></span></span></button>'
}
function gallery(){
  const paths=kinds.map((_,i)=>{
    const x=100+200*i
    const path='M 500 0 C 500 9 '+x+' 3 '+x+' 36'
    return '<path d="'+path+'"/><path class="pulse" pathLength="1" style="--order:'+i+'" d="'+path+'"/>'
  }).join('')
  return '<div class="gallery"><svg class="branchRail" aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 1000 36">'+paths+'</svg>'+
    kinds.map(specimen).join('')+'</div>'
}
function dirItem(item,i){
  const folder=!!item.children
  const items=folder?item.notes:[item],logos=[...new Set(items.map(n=>n.kind))].map(marksFor).join('')
  const detail=folder?item.detail:item.path
  const source=folder&&trail.length===1
  const tail=folder?'<b aria-label="'+items.length+' 份文档">'+serial(items.length)+'</b>'+icon('chevron-right'):icon('arrow-up-right')
  return '<button class="dirRow" data-action="branch" data-id="'+i+'" style="--order:'+(i%directorySize)+'" title="'+esc(detail)+'">'+
    '<i class="dirPort"></i><span class="dirSymbol">'+(source?logos:icon(folder?'folder':'file-text'))+'</span><span class="grow"><b class="cut">'+esc(item.name)+'</b><small class="cut">'+esc(detail)+'</small></span>'+
    (source?'':'<span class="dirOrigins">'+logos+'</span>')+tail+'</button>'
}
function directory(key){
  entries=contents(currentDir)
  const pages=Math.ceil(entries.length/directorySize)
  directoryPage=Math.min(directoryPage,pages-1)
  const start=directoryPage*directorySize
  const pager=pages>1?'<span class="row">'+ib('dirPage','chevron-left','上一页','-1')+'<small>'+serial(directoryPage+1)+' / '+serial(pages)+'</small>'+ib('dirPage','chevron-right','下一页','1')+'</span>':''
  const counts=[currentDir.children.size+' 个目录',currentDir.files.length?currentDir.files.length+' 份文档':''].filter(Boolean).join(' · ')
  const title=trail.length===1?{project:'选择项目',global:'选择来源',default:'选择来源',skills:'选择技能',agents:'选择范围'}[key]:trail.at(-1).label
  const section=entries.slice(start,start+directorySize)
  const lines=section.map((item,i)=>'<g style="--order:'+i+'"><path pathLength="1"/><path pathLength="1"/></g>').join('')
  return '<div class="archive folderLevel"><div class="exhibit" title="左右拖动查看模型，松手归位"><div class="artifactSlot" data-kit="'+key+'" aria-hidden="true">'+icon(pictograms[key])+'</div>'+
    '<div class="scanLegend"><span></span><b>'+icon('rotate-3d')+'拖动旋转</b><span></span></div></div>'+
    '<section class="libraryDetail"><div class="fileHead"><div class="between"><span class="archiveCode">'+typeCode[key]+'</span><small>'+counts+'</small></div>'+
    '<h2 class="cut" title="'+esc(title)+'">'+esc(title)+'</h2></div><div class="directories">'+
    section.map((item,i)=>dirItem(item,start+i)).join('')+
    '</div><div class="between fileFoot">'+pager+'</div></section><svg class="dirLinks" aria-hidden="true">'+lines+'<circle r="4"/></svg></div>'
}
function libraryPage(typing=false){
  const index=library(state)
  currentDir=index.root(project,filter,types)
  for(const [i,step] of trail.entries()){
    const next=currentDir.children.get(step.id)
    if(!next){trail.length=i;directoryPage=step.parentPage;flatten=false;break}
    if(i)step.label=next.name
    else index.populate(next)
    currentDir=next
  }
  const key=trail[0]?.id||'all'
  const searching=!!query.trim(),list=flatten||searching||!currentDir.children.size
  docs=[];entries=[]
  if(list){
    docs=index.documents(currentDir,query,types)
    fileIndex=Math.max(0,docs.findIndex(n=>n.id===fileId))
    if(docs.length)fileId=docs[fileIndex].id
  }
  const total=list?docs.length:currentDir.notes.length
  // Refining a query should not replay the entry of an already visible shelf.
  if(typing&&docs.length&&$('.shelf')){
    $('.vaultPath').outerHTML=breadcrumbs(total)
    $('.trail').scrollLeft=$('.trail').scrollWidth
    drawFile(true)
    return
  }
  const body=!list?(key==='all'?gallery():directory(key)):
    '<div class="archive">'+(docs.length?'<div class="shelf"><button data-action="openCurrent" class="archiveFace" aria-label="打开当前档案"></button><div class="shelfNav">'+ib('docPrev','chevron-left','上一份')+'<div class="position"></div>'+ib('docNext','chevron-right','下一份')+'</div></div><section class="libraryDetail"></section>':
      '<div class="zero">'+empty(searching?'当前目录没有匹配的文档':'当前范围没有这类文档')+'<div class="row">'+button('ascend',searching?'清除搜索':'上一级','arrow-left')+button('resetLibrary','查看全部记忆','layers-3')+'</div></div>')+'</div>'
  const priorDepth=+($('#list').dataset.depth||0)
  const arrive=$('.gallery')&&trail.length===1
  const back=$('.folderLevel')&&!trail.length
  if(!searching&&$('.libraryDetail')&&priorDepth!==trail.length)motion.leave($('.libraryDetail'))
  $('#list').dataset.depth=trail.length
  $('#list').innerHTML=breadcrumbs(total)+body
  if(arrive)$('.folderLevel')?.classList.add('arriving')
  if(back)$('.gallery')?.classList.add('returning')
  $('#main').scrollTop=0
  $('.trail').scrollLeft=$('.trail').scrollWidth
  if(docs.length)drawFile()
  else motion.archive('folder:'+JSON.stringify(trail.map(s=>s.id)))
  context($('#list'),priorDepth>trail.length)
}
function folderKeys(e){
  if(e.altKey||e.ctrlKey||e.metaKey||e.isComposing||/^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName))return false
  const buttons=[...document.querySelectorAll('.specimen,.dirRow')]
  if(!buttons.length)return false
  const paired=$('.gallery')&&matchMedia('(max-width:649px)').matches
  const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-1,ArrowDown:1}[e.key]
  if(!delta)return false
  const at=buttons.indexOf(document.activeElement)
  // A compact atlas has a row of three over a centred row of two.
  const vertical=e.key==='ArrowUp'||e.key==='ArrowDown'
  const index=at<0?(delta>0?0:buttons.length-1):
    paired&&vertical?[3,3,4,0,2][at]:(at+delta+buttons.length)%buttons.length
  e.preventDefault()
  buttons[index].focus({preventScroll:true})
  buttons[index].scrollIntoView({block:'nearest'})
  return true
}

function drawFile(typing=false){
  const n=docs[fileIndex],slot=$('.shelf')
  if(!slot||!n)return
  fileId=n.id
  const index=String(fileIndex+1).padStart(3,'0'),code=typeCode[category(n)]
  const page=Math.floor(fileIndex/perPage)
  const start=page*perPage,count=Math.ceil(docs.length/perPage)
  const rows=docs.slice(start,start+perPage).map((m,i)=>
    '<div class="docRow '+(m.id===n.id?'selected':'')+'"><button data-action="pickFile" data-id="'+(start+i)+'" title="'+esc(m.path)+'" aria-pressed="'+(m.id===n.id)+'">'+
    '<small class="fileNum">'+serial(start+i+1)+'</small>'+marksFor(m.kind)+'<span class="grow"><b class="cut">'+esc(noteName(m))+'</b><small class="cut">'+esc(noteMeta(m))+'</small></span>'+
    '<time title="'+fullTime(m.updated)+'">'+ago(m.updated)+'</time></button>'+ib('note','arrow-up-right','打开文档',m.id)+'</div>').join('')
  const panel=$('.libraryDetail')
  const visibleIds=JSON.stringify([page,docs.length,...docs.slice(start,start+perPage).map(item=>item.id)])
  const changed=panel.dataset.rows!==visibleIds
  const cursor=marker('.documents .selected',true)
  const prev=slot.dataset.index
  if(changed){
    panel.dataset.page=page
    panel.dataset.rows=visibleIds
    panel.innerHTML='<div class="fileHead"></div><div class="documents">'+rows+'</div><div class="between fileFoot">'+
      '<span class="row">'+(count>1?ib('pagePrev','chevron-left','上一页')+'<small>'+serial(page+1)+' / '+serial(count)+'</small>'+ib('pageNext','chevron-right','下一页'):'')+'</span>'+button('openCurrent','阅读文档','book-open','btn primary')+'</div>'
    if(!typing)motion.enter($('.documents'))
  }else{
    for(const el of panel.querySelectorAll('.docRow')){
      const on=Number(el.firstChild.dataset.id)===fileIndex
      el.classList.toggle('selected',on)
      el.firstChild.setAttribute('aria-pressed',String(on))
    }
  }
  $('.fileHead').innerHTML='<div class="between"><span class="archiveCode">'+types[category(n)]+'</span><small>'+vendors[n.kind]+' &nbsp;·&nbsp; '+(n.size/1024).toFixed(1)+' KB</small></div><h2 class="cut" title="'+esc(noteName(n))+'">'+esc(noteName(n))+'</h2><p class="cut" title="'+esc(n.path)+'">'+esc(n.path)+'</p>'
  const pos=$('.position')
  if(pos.firstElementChild){
    pos.querySelector('strong').textContent=index
    pos.querySelector('.marksBar').style.setProperty('--fraction',(fileIndex+1)/docs.length*100+'%')
  }else pos.innerHTML='<strong>'+index+'</strong><span class="marksBar" style="--fraction:'+((fileIndex+1)/docs.length*100)+'%"></span><small>'+String(docs.length).padStart(3,'0')+'</small>'
  if(prev!==undefined&&!typing){
    cursor();fileStep(fileIndex>Number(prev)?1:-1,changed)
  }
  slot.dataset.index=fileIndex
  slot.dataset.id=n.id
  slot.dataset.type=code
  slot.dataset.title=noteName(n)
  slot.dataset.vendor=vendors[n.kind]
  slot.dataset.total=docs.length
  slot.querySelector('.shelfNav').toggleAttribute('hidden',docs.length===1)
  slot.querySelector('.archiveFace').title='阅读 '+noteName(n)
  slot.querySelectorAll('.shelfNav button').forEach(b=>b.disabled=docs.length<2)
  motion.archive()
}
function selectFile(index){
  if(!docs.length||page!=='memory')return
  const next=(index+docs.length)%docs.length
  if(next===fileIndex)return
  fileIndex=next
  drawFile()
}
function flipPage(dir){
  const total=Math.ceil(docs.length/perPage)
  selectFile(((Math.floor(fileIndex/perPage)+dir+total)%total)*perPage)
}
let lastWheel=0
document.addEventListener('wheel',e=>{
  if(!e.target.closest('.shelf')||e.ctrlKey||dialog.open||!e.deltaY||docs.length<2)return
  e.preventDefault()
  if(performance.now()-lastWheel<175)return
  lastWheel=performance.now()
  selectFile(fileIndex+Math.sign(e.deltaY))
},{passive:false})



let syncMode='unified',fromId='',toId='',plan=null,showHidden=false
const selectedMembers=new Set()
const claudeAccounts=()=>state.accounts.filter(a=>a.kind==='claude')
const availableMembers=()=>state.accounts.filter(a=>!a.hidden||showHidden)
const members=()=>availableMembers().filter(a=>selectedMembers.has(a.id))
const cxRoute=()=>account(fromId)?.kind==='codex'&&account(toId)?.kind==='codex'
const withVendor=a=>vendors[a.kind]+' · '+a.label

function setPair(id){
  const list=visible(),src=account(id)||list[0]
  fromId=src?.id
  toId=(list.find(a=>a.id!==fromId&&a.kind===src?.kind&&a.id===toId)||
        list.find(a=>a.id!==fromId&&a.kind===src?.kind)||list.find(a=>a.id!==fromId))?.id
}
// These paths live on the same perspective plane as the selector. Use
// pre-transform layout coordinates, including each list's own scroll offset.
let clearMemberWires,refreshMemberWires
function bindMemberWires(){
  clearMemberWires?.()
  const hub=$('.constellation'),svg=hub?.querySelector('svg.signalPaths')
  if(!svg)return
  const stage=hub.querySelector('.cl-stage'),sides=[...hub.querySelectorAll('.memberSide')]
  const tracks=new Map()
  let frame
  function paint(){
    frame=0
    const w=stage.offsetWidth,h=stage.offsetHeight
    if(!w||!h)return
    const center=stage.offsetTop+h/2
    const cut=Math.min(w/3.6,h/4.9)*1.32
    const paths=new Map()
    for(const [index,side] of sides.entries()){
      const base=side.offsetTop,port=side.clientHeight
      const start=index?w+10:-10,end=w*.5+(index?1:-1)*cut*.923
      for(const el of side.querySelectorAll('[aria-checked=true]')){
        const rel=el.offsetTop+el.offsetHeight/2-side.scrollTop
        if(rel<0||rel>port)continue
        const y=base+rel,join=center+.21*(y-center)
        const t=(end-start)*.58
        paths.set(el.dataset.id,'M'+start+' '+y+'C'+(start+t)+' '+y+' '+(end-t)+' '+join+' '+end+' '+join)
      }
    }
    for(const [id,track] of tracks)if(!paths.has(id)){
      track.remove();tracks.delete(id)
    }
    for(const [id,d] of paths){
      let track=tracks.get(id)
      if(!track){
        track=document.createElementNS(svg.namespaceURI,'g')
        for(let i=0;i<2;i++){
          const path=document.createElementNS(svg.namespaceURI,'path')
          path.setAttribute('pathLength','1');track.append(path)
        }
        tracks.set(id,track);svg.append(track)
      }
      for(const node of track.children)if(node.getAttribute('d')!==d)node.setAttribute('d',d)
    }
  }
  function schedule(){frame||=requestAnimationFrame(paint)}
  const resize=new ResizeObserver(schedule)
  for(const el of [hub,stage,...sides])resize.observe(el)
  for(const el of sides)el.addEventListener('scroll',schedule,{passive:true})
  clearMemberWires=()=>{
    cancelAnimationFrame(frame);resize.disconnect()
    for(const el of sides)el.removeEventListener('scroll',schedule)
    clearMemberWires=refreshMemberWires=null
  }
  refreshMemberWires=schedule
  schedule()
}
function roster(){
  const list=availableMembers(),picked=members()
  const n=state.accounts.length-visible().length
  const markup=a=>'<button type="button" class="member" role="checkbox" aria-checked="'+selectedMembers.has(a.id)+
    '" data-action="member" data-id="'+esc(a.id)+'" title="'+esc(withVendor(a))+'">'+
    '<span class="memberBox">'+icon('check')+'</span>'+marksFor(a.kind)+
    '<span class="memberCopy"><b class="cut">'+esc(a.label)+'</b><small>'+vendors[a.kind]+
    (a.hidden?' · 隐藏':'')+(a.running?' · 仅来源':!a.logged?' · 待登录':'')+'</small></span><i aria-hidden="true"></i></button>'
  const side=parity=>'<div class="memberSide">'+list.filter((_,i)=>i%2===parity).map(markup).join('')+'</div>'
  return '<div class="memberBar"><strong aria-live="polite" id="memberCount">已选 '+picked.length+' / '+list.length+'</strong>'+
    (n?button('hiddenMembers',showHidden?'收起隐藏账号':'显示隐藏账号 · '+n,'','link'):'')+
    button('toggleMembers',picked.length===list.length?'清空':'全选','','link')+'</div>'+
    '<div class="constellation">'+side(0)+'<div class="cl-stage" aria-hidden="true"><svg class="signalPaths" focusable="false"></svg></div>'+side(1)+'</div>'+
    '<button class="activate" data-action="memberPlan" '+(picked.length<2?'disabled':'')+'>'+icon('layers')+
      '预览统一范围<span>'+(picked.length<2?'至少选择两个账号':picked.length+' 个账号')+'</span>'+icon('arrow-up-right')+'</button>'
}
function chooseMembers(id){
  const list=availableMembers()
  if(id){
    if(!list.some(a=>a.id===id))return
    selectedMembers[selectedMembers.has(id)?'delete':'add'](id)
  }else{
    const how=members().length===list.length?'delete':'add'
    for(const a of list)selectedMembers[how](a.id)
  }
  for(const el of document.querySelectorAll('.member'))el.setAttribute('aria-checked',selectedMembers.has(el.dataset.id))
  const n=members().length
  $('#memberCount').textContent='已选 '+n+' / '+list.length
  $('[data-action=toggleMembers]').textContent=n===list.length?'清空':'全选'
  $('[data-action=memberPlan]').disabled=n<2
  $('[data-action=memberPlan] span').textContent=n<2?'至少选择两个账号':n+' 个账号'
  $('.syncOptions').innerHTML=syncOptions()
  refreshMemberWires?.()
  updateSpace()
}
function objectRoute(list){
  const select=(id,val,options)=>{
    const a=account(val),label=id==='fromId'?'来源账号':'目标账号'
    return '<label><span class="terminal"></span><span class="routeLabel">'+marksFor(a.kind)+label+(a.running?'<i class="dot online" title="运行中"></i>':'')+'</span>'+
      '<select aria-label="'+label+'" title="'+esc(withVendor(a))+'" id="'+id+'">'+options.map(a=>'<option value="'+esc(a.id)+'" '+(a.id===val?'selected':'')+'>'+esc(withVendor(a))+(a.running?' · 运行中':'')+'</option>').join('')+'</select></label>'
  }
  const link='<span class="transfer" aria-hidden="true"><i></i><svg viewBox="0 0 32 20"><path d="M3 3l7 7-7 7m12-14 7 7-7 7"/></svg><i></i></span>'
  if(list.length<2)return '<div class="needPair"><p>需要两个可见账号。</p>'+button('nav','管理账号','users','btn','accounts')+'</div>'
  return '<div class="route">'+select('fromId',fromId,list)+link+ib('swap','move-horizontal','对调来源和目标')+select('toId',toId,list.filter(a=>a.id!==fromId))+'</div>'+
    (account(toId).running?'<div class="warnBox"><span>目标正在运行，可先预览。</span>'+button('closeWindow','退出目标','power','link',toId)+'</div>':
      '<p>仅写入目标账号，保留各自登录。</p>')+
    '<button class="activate" data-action="projectPlan">'+icon('folders')+'选择项目和会话<span>先预览</span>'+icon('arrow-up-right')+'</button>'
}
function syncOptions(){
  const pair=syncMode==='object',list=pair?[account(fromId),account(toId)].filter(Boolean):members()
  const mixed=new Set(list.map(a=>a.kind)).size>1
  const cx=pair&&list.length===2&&cxRoute()
  const cl=pair&&list.length===2&&list.every(a=>a.kind==='claude')
  const more=(op,name,ico,id='')=>button(op,name,ico,'menuitem',id)
  const text=mixed?'跨平台保留标题、项目目录和文字对话。工具调用、附件和账号设置留在原平台。':
    pair?'从来源账号选一个项目，或展开后只选几条会话。':'选择要合并的账号，可混选 Claude 和 Codex。运行中的账号只提供会话。'
  return '<div class="syncBrief"><b>'+(mixed?'跨平台同步':pair?'单向传输':'合并所选账号')+'</b><p>'+text+'</p></div>'+
    (cx?autoCodex()+'<div class="optionGroup">'+more('cxPlan','单独选会话','list')+more('cxAll','同步全部会话','messages-square')+'</div>':'')+
    '<div class="optionGroup">'+(cx?more('cxUndoAsk','撤销目标上次同步','undo-2'):more('latestTransfer','撤销最近一批','undo-2'))+
    more('folder','同步备份','folder-open','codexBackups')+'</div>'+
    (cl?'<details class="earlier"><summary>旧版 Claude 记录</summary>'+more('undoAsk','撤销旧版同步','undo-2')+more('folder','旧版备份','folder-open','backups')+'</details>':'')
}
function syncPage(){
  const list=visible()
  if(!list.some(a=>a.id===fromId))setPair(active()?.id)
  if(!list.some(a=>a.id===toId)||toId===fromId)toId=list.find(a=>a.id!==fromId)?.id
  for(const id of selectedMembers)if(!availableMembers().some(a=>a.id===id))selectedMembers.delete(id)
  return '<div class="section-title"><h1>同步中心</h1></div>'+
    '<div class="syncGrid"><div class="syncBody">'+tabs({unified:'统一同步',object:'对象同步'},syncMode,'syncMode')+
    (syncMode==='unified'?roster():objectRoute(list))+'</div><aside class="syncOptions">'+syncOptions()+'</aside></div>'
}
function claudeConfirm(){
  const all=claudeAccounts()
  const members=all.map(a=>'<li><b>'+esc(a.label)+'</b><span>'+[a.hidden?'已隐藏':'',!a.logged?'待登录':a.running?'运行中':''].filter(Boolean).join(' · ')+'</span></li>').join('')
  return modal('同步 Claude 会话','<div class="stack"><p>合并本机 '+all.length+' 个账号的 Claude Code 会话列表，修改前自动备份。</p>'+
    '<ul class="clMembers">'+members+'</ul><div class="info">仅写入已登录且建立过 Code 会话的账号。'+(all.some(a=>a.hidden)?'含已隐藏账号，':'')+'请确认这些账号都可以共享会话。</div></div>',
    button('close','取消')+button('sync','确认同步','refresh-cw','btn primary'))
}
async function runSync(op){
  if(op==='preview'){
    const rev=modal('Claude 同步',spinner)
    const data=await request(op)
    if(revision===rev)modal('Claude 同步预览','<pre>'+esc(data.details)+'</pre>',button('close','返回')+button('clAsk','开始同步','refresh-cw','btn primary'),true)
    return
  }
  return syncResult(op,{},op==='undo'?'正在撤销 Claude 同步':'正在同步 Claude','Claude 同步结果')
}
function syncResult(op,params,progress,title){
  return tasks.run(progress,async job=>{
    job.update('请保持相关窗口状态不变。')
    const data=await request(op,params)
    let details=data.details,warning=false
    job.update('正在刷新本地索引…')
    try{await load(true)}catch(e){warning=true;details+='\n刷新状态失败 · '+e.message}
    return {title,warning,show:()=>modal(title,'<pre>'+esc(details)+'</pre>',button('close','完成'),true)}
  })
}
async function previewCodex(undo=false,all=false,target=toId){
  if(tasks.busy)return notify('请等当前操作结束后再同步')
  const source=fromId
  const rev=modal(undo?'正在检查撤销批次':'正在检查会话',spinner)
  if(!undo){
    const fresh=await request('state',{force:true})
    if(revision!==rev)return
    state=fresh
  }
  const res=await request('codexPreview',undo?{target,undoOnly:true}:{source,target})
  if(revision!==rev)return
  plan={...res,source,target,selected:new Set()}
  if(undo){
    if(!plan.last){closeDialog();return notify('这个目标账号没有可撤销的批次')}
    if(plan.locked){closeDialog();return notify('请先完全退出目标 Codex',true)}
    return modal('撤销 Codex 同步','<p>将「'+esc(account(target).label)+'」上批新增的会话归档，恢复上批追加前的进度。已续写的会话会保留。</p>',button('close','取消')+button('cxUndo','确认撤销','undo-2','btn primary'))
  }
  if(all){
    plan.selected=new Set(plan.rows.filter(ready).map(r=>r.id))
    if(!plan.selected.size){closeDialog();return notify('没有需要同步的会话')}
    if(!plan.locked)return confirmCopies()
  }
  selectCopies()
}
const ready=r=>['新增','追加进度','同 ID 待校验'].includes(r.status)
function selectCopies(){
  modal('选择 Codex 会话',
    '<div class="stack">'+routeNames(plan.source,plan.target)+'<div class="info">'+(plan.locked?'请在目标 Codex 中退出应用，再点「重新检测目标」。已勾选的会话会保留。':'保留原 ID。仅追加可验证的后续进度，已归档、已删除或两边分叉的会话不会覆盖。')+'</div>'+
    '<div class="between">'+searchField('cxQuery','按项目或标题查找',plan.query)+button('togglePlan','全选当前','list','link')+'</div><div id="cxList"></div></div>',
    '<span class="grow" id="chosenCount"></span>'+button('close','取消')+(plan.locked?button('recheck','重新检测目标','refresh-cw','btn primary'):button('cxCheck','核对所选','arrow-right','btn primary')),true)
  showCopies()
}
function showCopies(){
  const q=plan.query=$('#cxQuery').value
  const pool=plan.rows.filter(r=>{const c=chat(r.id);return c&&hit(q,c.title,projectName(projectOf(c)))})
  $('#cxList').innerHTML=pool.map(r=>{
    const c=chat(r.id)
    return '<label class="copyRow"><input type="checkbox" value="'+r.id+'" '+(ready(r)?'':'disabled ')+(plan.selected.has(r.id)?'checked':'')+'><span class="grow cut" title="'+esc(c.title)+'">'+esc(c.title)+'<small>'+esc(projectName(projectOf(c)))+' · '+ago(c.updated)+'</small></span><small>'+r.status+'</small></label>'
  }).join('')||empty('没有匹配的会话')
  updatePlan()
}
function updatePlan(){
  $('#chosenCount').textContent='已选 '+plan.selected.size+' / 可同步 '+plan.rows.filter(ready).length
  if($('[data-action=cxCheck]'))$('[data-action=cxCheck]').disabled=!plan.selected.size
  const boxes=[...document.querySelectorAll('#cxList input:enabled')]
  const toggle=$('[data-action=togglePlan]')
  toggle.disabled=!boxes.length
  toggle.innerHTML=icon('list')+(boxes.length&&boxes.every(b=>b.checked)?'清空':'全选')+(plan.query?'匹配':'当前')
}
function confirmCopies(){
  const dest=account(plan.target)
  modal('同步到 '+dest.label,'<div class="stack"><p>从「'+esc(account(plan.source).label)+'」向「'+esc(dest.label)+'」同步 '+plan.selected.size+' 条原会话。请确认有权在目标账号使用这些资料。</p><div class="info">完整的本地会话文件可能含提示、工具记录、项目内容、内嵌图片和敏感文字。外部文件、账号设置和登录凭据文件不迁移。不会发送新消息。</div><small>请先结束相关任务，保持目标 Codex 退出。同步后从目标历史打开原会话，请勿两边同时续写。</small></div>',
    button('cxBack','返回选择')+button('cxStart','确认同步','refresh-cw','btn primary'))
}

function copyThreads(){
  const {rows,source,target,selected}=plan
  const list=rows.filter(r=>selected.has(r.id))
  if(!list.length)return notify('请先选择会话')
  return tasks.run('正在同步 Codex',async job=>{
    const batch=crypto.randomUUID()
    let done=0,processed=0
    const failures=[]
    try{
      for(let i=0;i<list.length&&!job.stopping;i+=6){
        job.update('请保持目标窗口关闭',i,list.length)
        const sub=list.slice(i,i+6)
        const selection=Object.fromEntries(sub.map(r=>[r.id,r.stamp]))
        const result=await request('codexSync',{source,target,batch,selection})
        done+=result.done;processed+=sub.length
        failures.push(...result.failed.map(([id,msg])=>(chat(id)?.title||'会话')+' · '+msg))
      }
    }catch(e){failures.push(e.message)}
    job.update('正在刷新会话索引…',processed,list.length)
    try{await load(true)}catch(e){failures.push('刷新状态失败 · '+e.message)}
    const msg='已同步 '+done+' 条，未完成 '+(list.length-done)+' 条'
    const title=job.stopping&&processed<list.length?'已停止同步':failures.length?'部分会话未完成':'Codex 同步结果'
    return {title,warning:!!failures.length,show:()=>modal(title,'<p>'+msg+'</p>'+(failures.length?'<pre>'+esc(failures.join('\n'))+'</pre>':''),button('close','完成')+button('launch','打开目标账号','arrow-up-right','btn primary',target))}
  },{canStop:true})
}
// Project sync and the all-account entry share one immutable server preview.
let union=null
const amount=g=>g.copy+g.create+g.attach+(g.restore||0)+(g.publish||0)
const currentGroups=u=>u.cx.projects.filter(g=>u.chosen.has(g.id)).map(chosenGroup)
function writeTargets(u,list){
  return u.cx.accounts.filter(a=>!a.blocked&&(!u.pair||a.id===u.target)&&
    list.some(g=>!g.targets||g.targets.includes(a.id)))
}
function desktopWarning(accounts){
  const names=accounts.filter(a=>a.desktop===false).map(a=>a.label)
  return names.length?'「'+names.join('、')+'」桌面端尚未初始化或缺少桌面索引。可同步到原生项目，无法核验桌面侧栏。建议先打开目标 Codex，完全退出后重新检测。':''
}
const projectTitle=p=>p.roots.join('  ·  ')||'无根目录'

function accountsLine(list){
  const rows='<div class="participants">'+list.map(a=>'<span class="'+(a.blocked?'held':'')+'">'+esc(a.label)+(a.blocked?' · '+esc(a.blocked):'')+'</span>').join('')+'</div>'
  const blocked=list.filter(a=>a.blocked).length
  return list.length<=4?rows:'<details class="memberList"><summary>查看 '+list.length+' 个账号'+(blocked?' · '+blocked+' 个暂不写入':'')+'</summary>'+rows+'</details>'
}
function routeNames(source,target){
  return '<div class="routeNames"><span><small>来源</small>'+esc(account(source)?withVendor(account(source)):source)+'</span>'+icon('arrow-right')+
    '<span><small>目标</small>'+esc(account(target)?withVendor(account(target)):target)+'</span></div>'
}
async function openUnion(mode='unified',hidden=false,preserve=false,onlyProjects=false){
  if(tasks.busy)return notify('请等当前操作结束后再同步')
  const pair=mode==='pair'||mode==='choose',prev=preserve?union:null
  const ids=prev?prev.ids:pair?[fromId,toId]:members().map(a=>a.id)
  if(ids.length<2||new Set(ids).size!==ids.length||ids.some(id=>!account(id)))return notify('请重新选择账号')
  // Rechecking a preview must never widen its participants, projects or sessions.
  const previous=prev?.loaded?new Set(prev.chosen):prev?.previous
  const u=union={mode,ids,hidden,pair,previous,query:prev?.query||'',loose:prev?.loose??!pair,expand:prev?.expand??true,
    scroll:prev?($('.dlgbody:has(#unionList)')?.scrollTop??prev.scroll):0,checked:new Set(),opened:new Set(prev?.opened),
    restore:pair&&!!prev?.restore,source:ids[0],target:ids[1],chosen:new Set(),cx:{accounts:[],projects:[],warnings:[]}}
  const rev=modal(pair?'对象同步':'统一同步','<div class="empty"><div class="spinner"></div>正在核对项目和会话…</div>','',true)
  try{
    u.cx=await request('projectPreview',pair?{source:u.source,target:u.target,restoreUndone:u.restore}:{members:ids,includeHidden:hidden})
    if(revision!==rev)return
    for(const g of u.cx.projects){
      if(!amount(g))continue
      const pick=previous?previous.has(g.id):mode!=='choose'&&(!g.unassigned||!onlyProjects&&!pair)
      if(!pick)continue
      if(pair&&g.sessions?.length){
        const selected=g.sessions.filter(s=>!previous||prev.checked.has(s.id))
        if(!selected.length)continue
        for(const s of selected)u.checked.add(s.id)
      }
      u.chosen.add(g.id)
    }
    u.loaded=true
  }catch(e){u.cx.warnings.push(e.message)}
  if(revision===rev)showUnion()
}
function showUnion(){
  const u=union,{cx,pair}=u
  const heading=pair?routeNames(u.source,u.target):accountsLine(cx.accounts.map(a=>({...a,label:account(a.id)?withVendor(account(a.id)):a.label})))
  const n=cx.projects.filter(g=>!g.unassigned&&amount(g)).length
  const singles=cx.projects.filter(g=>g.unassigned).reduce((n,g)=>n+g.copy,0)
  const s=heading+'<section class="mergeGroup"><div class="between"><strong>同步范围</strong><small>'+n+' 个项目可同步'+(singles?' · '+singles+' 条独立会话':'')+'</small></div>'+
      (cx.previewOnly?'<div class="info">当前仅可预览。'+esc(cx.accounts.find(a=>a.id===u.target)?.blocked||'')+'。请确认目标已初始化并完全退出，再点「重新检测」。</div>':
       cx.accounts.some(a=>a.blocked)?'<div class="info">仅写入已退出且初始化过的账号。退出后可重新检测。</div>':'')+
      (cx.warnings.length?'<details class="notice" '+(!cx.projects.length?'open':'')+'><summary>有 '+cx.warnings.length+' 项需要核对</summary><pre>'+esc(cx.warnings.join('\n'))+'</pre></details>':'')+
      (pair&&cx.recoverable?'<label class="check recoverable"><input type="checkbox" id="restoreUndone" '+(u.restore?'checked':'')+'><span>允许恢复 Relay 撤销的副本 · '+cx.recoverable+' 条<small>勾选后再选择要恢复的项目。仅限未更改的副本，手动归档的会话会保留。</small></span></label>':'')+
      '<p id="desktopWarning" class="notice" hidden></p>'+
      (cx.projects.length?'<div class="between projectFind">'+searchField('unionQuery',pair?'查找项目、路径或会话':'按项目名或路径查找',u.query)+button('onlyProjects','只选项目','folders','link')+button('unionSelect','全选','list','link')+'</div><div id="unionList"></div>':
      u.loaded&&!cx.warnings.length?'<div class="empty">没有可同步的项目或会话</div>':'')+
      (cx.last&&!pair?button('latestTransfer','撤销最近一批','undo-2','link unionUndo'):'')+'</section>'
  modal(pair?'对象同步':'统一同步','<div class="mergeSheet">'+s+'</div>',
    '<span class="grow" id="unionCount" aria-live="polite"></span>'+button('unionReload','重新检测','refresh-cw')+button('unionReview','核对范围','arrow-right','btn primary'),true)
  drawGroups()
  if($('#unionList'))$('.dlgbody').scrollTop=u.scroll||0
}
function setGroup(id,selected){
  const u=union
  u.chosen[selected?'add':'delete'](id)
  for(const c of u.cx.projects.find(g=>g.id===id)?.sessions||[])u.checked[selected?'add':'delete'](c.id)
}
function chosenGroup(g){
  const u=union
  if(!u.pair||!g.sessions?.length)return g
  const sessions=g.sessions.filter(c=>u.checked.has(c.id))
  const count=op=>sessions.filter(s=>s.op===op).length
  return {...g,copy:count('copy')+count('exchange'),restore:count('restore'),attach:count('attach'),sessions}
}
function sessionChoices(g){
  if(!union.pair||!g.sessions?.length)return ''
  const n=chosenGroup(g).sessions.length
  const open=union.opened.has(g.id)||union.query&&g.sessions.some(c=>hit(union.query,c.title))
  return '<details class="sessionChoices" data-group="'+esc(g.id)+'" '+(open?'open':'')+'><summary>选择会话 <span>'+n+' / '+g.sessions.length+'</span></summary>'+
    '<div class="sessionBranches">'+g.sessions.map(c=>'<label><input type="checkbox" class="sessionChoice" value="'+esc(c.id)+'" '+
      (union.checked.has(c.id)?'checked':'')+'>'+esc(c.title)+'</label>').join('')+'</div></details>'
}
function syncChoices(){
  const u=union
  for(const box of document.querySelectorAll('#unionList .projectPick input:enabled')){
    const row=box.closest('.groupEntry')
    box.checked=u.chosen.has(box.value)
    const list=row.querySelector('.sessionChoices')
    if(!list)continue
    const choices=[...list.querySelectorAll('input')]
    for(const input of choices)input.checked=u.checked.has(input.value)
    const n=choices.filter(c=>c.checked).length
    box.indeterminate=!!n&&n!==choices.length
    list.querySelector('summary span').textContent=n+' / '+choices.length
    row.querySelector('.groupPlan').textContent=box.indeterminate?'已选 '+n+' 条':row.dataset.plan
  }
}
function projectChoice(g){
  const info=[g.create?'新建 '+g.create+' 个项目':'',g.copy?(union.pair?'同步 '+g.copy+' 条':'写入 '+g.copy+' 份'):'',g.restore?'恢复 '+g.restore+' 条':'',g.attach?'补归属 '+g.attach+' 条':'',g.publish?'补登侧栏 '+g.publish+' 个':''].filter(Boolean).join(' · ')
  const path=projectTitle(g)
  const detailed=g.roots.length>1||path.length>49
  const first=g.roots[0]||path
  const summary=first.length>49?'…'+first.slice(-48):first
  const folders=detailed?'<details class="roots"><summary>查看完整目录'+(g.roots.length>1?' · '+g.roots.length:'')+'</summary><pre>'+esc(g.roots.join('\n'))+'</pre></details>':''
  return '<div class="groupEntry" data-plan="'+esc(info)+'"><label class="projectPick"><input type="checkbox" value="'+esc(g.id)+'" '+(amount(g)?'':'disabled ')+(union.chosen.has(g.id)?'checked':'')+'>'+
    '<span class="grow"><strong>'+esc(g.name)+'</strong><small> · '+g.threads+' 条</small><span class="groupPath" title="'+esc(path)+'">'+esc(summary)+'</span></span>'+
    '<span class="groupPlan">'+(info||(g.issues.length?'已保护':union.cx.accounts.some(a=>a.blocked)?'暂无可写入项':'已一致'))+'</span></label>'+folders+sessionChoices(g)+
    (g.issues.length?'<details><summary>'+g.issues.length+' 项跳过 · 展开原因</summary><pre>'+esc(g.issues.join('\n'))+'</pre></details>':'')+'</div>'
}
function drawGroups(){
  const u=union,container=$('#unionList')
  if(container){
    u.query=$('#unionQuery').value
    const projects=u.cx.projects.filter(g=>hit(u.query,g.name,...g.roots)||g.sessions?.some(c=>hit(u.query,c.title))).sort((a,b)=>Number(!!amount(b))-Number(!!amount(a))||b.threads-a.threads)
    const assigned=projects.filter(g=>!g.unassigned),loose=projects.filter(g=>g.unassigned)
    const count=loose.reduce((n,g)=>n+g.copy,0)
    const extra=loose.length?'<details class="independent" '+(u.loose||u.query?'open':'')+'><summary>独立会话 · '+count+' 条可同步</summary><small>这些会话没有所属项目，选中后仍会单独显示。</small>'+loose.map(projectChoice).join('')+'</details>':''
    container.innerHTML=assigned.map(projectChoice).join('')+extra||empty('没有匹配的项目')
    for(const group of container.querySelectorAll('.sessionChoices'))group.ontoggle=()=>{
      if(group.isConnected&&!u.query)u.opened[group.open?'add':'delete'](group.dataset.group)
    }
    const pane=container.closest('.dlgbody'),bar=container.previousElementSibling
    if(pane.scrollTop>bar.offsetTop)pane.scrollTop=bar.offsetTop
    const section=container.querySelector('.independent')
    if(section)section.ontoggle=()=>{
      if(!section.isConnected||u!==union)return
      if(!u.query)u.loose=section.open
      countUnion()
    }
  }
  countUnion()
}
const visibleChoices=()=>[...document.querySelectorAll('#unionList .projectPick input:enabled')].filter(b=>!b.closest('details:not([open])'))
function countUnion(){
  const u=union
  const parts=[]
  syncChoices()
  {
    const picked=currentGroups(u)
    const single=picked.filter(g=>g.unassigned).reduce((n,g)=>n+g.copy,0)
    const grouped=picked.filter(g=>!g.unassigned)
    const warning=$('#desktopWarning')
    const message=desktopWarning(writeTargets(u,grouped))
    warning.textContent=message
    warning.hidden=!message
    const restoring=picked.reduce((n,g)=>n+(g.restore||0),0)
    const copies=grouped.reduce((n,g)=>n+g.copy,0),links=grouped.reduce((n,g)=>n+g.attach,0)
    parts.push(!picked.length&&u.pair&&!u.cx.previewOnly?'请勾选项目或展开后选择会话':(u.cx.previewOnly?'预览 · ':'')+grouped.length+' 个项目 · '+copies+' 条项目会话'+(restoring?' · 恢复 '+restoring+' 条':'')+(links?' · 补 '+links+' 条归属':'')+(single?' · '+single+' 条独立会话':''))
    const toggle=$('[data-action=unionSelect]')
    if(toggle){
      const boxes=visibleChoices(),clear=boxes.length&&!boxes.some(b=>!b.checked)
      toggle.disabled=!boxes.length
      toggle.innerHTML=icon('list')+(clear?'清空':'全选')+(u.query?'匹配':'当前')
      toggle.title='只影响当前筛选中已展开的选项'
    }
  }
  $('#unionCount').textContent=parts.join(' · ')
  $('[data-action=unionReview]').disabled=!!u.cx.previewOnly||!u.chosen.size
}
function reviewUnion(){
  const u=union
  u.scroll=$('.dlgbody')?.scrollTop||0
  const list=currentGroups(u)
  const totals=k=>list.reduce((n,g)=>n+(g[k]||0),0)
  const targets=writeTargets(u,list)
  const groupedTargets=writeTargets(u,list.filter(g=>!g.unassigned)).filter(a=>account(a.id)?.kind==='codex')
  const warning=desktopWarning(groupedTargets)
  const mixed=list.some(g=>g.converted)||new Set(u.ids.map(id=>account(id)?.kind)).size>1
  const loose=list.filter(g=>g.unassigned).reduce((n,g)=>n+g.copy,0)
  let lines=u.pair?routeNames(u.source,u.target):''
  const count=list.filter(g=>!g.unassigned).length,copies=totals('copy')-loose
  const impact=[count?'已选 '+count+' 个项目':'',
    totals('create')?'新建 '+totals('create')+' 个项目':'',
    copies?'同步 '+copies+' 条项目会话':'',
    totals('attach')?'补齐 '+totals('attach')+' 条归属':'',
    totals('publish')?'补登侧栏 '+totals('publish')+' 个项目':''].filter(Boolean)
  lines+=(impact.length?'<p>'+impact.join('，')+'。'+(targets.length>1?'写入数量按目标账号累计。':'')+'</p>':'')+
    (warning?'<p class="notice">'+esc(warning)+'</p>':'')+
    (totals('restore')?'<p class="notice">将恢复 '+totals('restore')+' 条此前由 Relay 撤销的会话，沿用原编号和项目归属。手动归档的会话不会恢复。</p>':'')+
    (loose?'<p class="notice">另有 '+loose+' 条独立会话。只想同步项目，可返回点击「只选项目」。</p>':'')+
    (groupedTargets.some(a=>a.desktop!==false)?'<label class="check"><input id="expandProjects" type="checkbox" '+(u.expand?'checked':'')+'>核验通过后展开目标 Codex 侧栏的「项目」</label>':'')+
    (u.pair?'':'<p>将写入　'+esc(targets.map(a=>account(a.id)?withVendor(account(a.id)):a.label).join('、'))+'</p>')+
    '<details><summary>核对已选项目和目录</summary><pre>'+esc(list.map(g=>g.name+' · '+projectTitle(g)+
      (g.sessions?.length?'\n'+g.sessions.map(s=>'  └ '+s.title).join('\n'):'')).join('\n'))+'</pre></details>'
  const blocked=u.cx.accounts.filter(a=>a.blocked)
  if(blocked.length&&!u.pair)lines+='<p class="notice">暂不写入 '+esc(blocked.map(a=>a.label).join('、'))+'。退出并重新检测后可补齐。</p>'
  if(mixed)lines+='<p class="notice">跨平台仅转换本机 Claude Code 与 Codex 的文字对话，按项目目录归类。不传工具调用、附件、云端聊天和登录凭据。Claude 本地正文为共享文件，追加前会核对所有引用账号。</p>'
  modal(u.pair?'核对对象同步':'核对统一范围','<div class="stack">'+lines+
    '<div class="info">保留各自登录。同平台完整会话可能包含提示、工具输出、图片及敏感内容。请确认目标账号有权使用这些资料。不会复制工程文件、更改启动前同步设置或发送消息。</div></div>',
    button('unionBack','返回选择')+button('unionRun',totals('restore')?'确认恢复并同步':u.pair?'确认同步':'确认统一','refresh-cw','btn primary'))
}
async function latestTransfer(){
  if(tasks.busy)return notify('请等当前操作结束')
  const rev=modal('正在核对最近一批同步',spinner)
  const data=await request('transferHistory')
  if(revision!==rev)return
  if(!data.run)return modal('撤销同步','<p>没有可撤销的统一同步或跨平台批次。原有单向 Codex 同步可在对应目标下撤销。</p>',button('close','返回'))
  const names=data.targets.map(id=>account(id)?withVendor(account(id)):id).join('、')
  modal('撤销最近一批同步','<div class="stack"><b>'+esc(names)+'</b><p>'+esc(new Date(data.time*1000).toLocaleString())+' · '+data.count+' 条会话</p>'+
    '<p>请先完全退出以上目标账号。撤回新增记录或归档副本，恢复追加前的进度，保留之后续写过的记录。</p></div>',
    button('close','取消')+button('unionUndo','确认撤销','undo-2','btn primary',data.run))
}
function executeUnion(){
  const u=union,out=[],errors=[],reports=[]
  const expandProjects=$('#expandProjects')?.checked===true
  return tasks.run(u.pair?'正在同步项目':'正在统一账号',async job=>{
    let done=0,changes=0,restored=0,k=0,total=0
    const display=t=>job.update(t,k,total)
    let progress='',claudeDone=0
    try{
      if(u.chosen.size&&!job.stopping){
        const token=u.cx.token
        const sessions=u.pair&&u.checked.size?[...u.checked]:undefined
        total=(await request('projectBegin',{token,sessions,selected:[...u.chosen],expandProjects,restoreUndone:u.restore&&currentGroups(u).some(g=>g.restore)})).total
        while(k<total&&!job.stopping){
          display('第 '+(k+1)+' / '+total+' 组，已写入 '+done+' 条'+(k+1===total?' · 本组完成后核验项目归属':''))
          const item=await request('projectStep',{token,remaining:total-k})
          reports.push(...(item.reports||[]));out.push(...(item.hints||[]))
          done+=item.done;claudeDone+=item.claudeDone||0;restored+=item.restored||0;changes+=item.extras;errors.push(...item.errors);k++
        }
        if(job.stopping&&k<total){
          display('正在核验已处理项目…')
          const part=await request('projectStop',{token,remaining:total-k})
          reports.push(...(part.reports||[]));errors.push(...part.errors)
          progress='已处理 '+k+' / '+total+' 组，剩余 '+(total-k)+' 组未启动。'
          out.push(...(part.hints||[]))
        }
      }
    }catch(e){errors.push(e.message)}
    const groups=currentGroups(u)
    const grouped=groups.some(g=>!g.unassigned)
    {
      if(!reports.length&&(changes||done>claudeDone||restored)&&grouped&&writeTargets(u,groups.filter(g=>!g.unassigned)).some(a=>account(a.id)?.kind==='codex'))
        errors.push('项目核验未完成，请在目标账号退出后重新检测。')
      for(const a of u.cx.accounts.filter(a=>a.blocked))out.push(a.label+' · '+a.blocked+'，未写入')
      out.push(...u.cx.warnings)
      for(const g of groups)if(g.issues.length)out.push(g.name+' · 跳过 '+g.issues.length+' 项')
    }
    job.update('正在刷新本地索引…',k,total)
    try{await load(true)}catch(e){errors.push('刷新状态失败 · '+e.message)}
    const stopped=job.stopping&&u.chosen.size&&(!total||k<total)
    const failed=errors.length>0||reports.some(r=>!r.ok)
    const limited=reports.some(r=>!r.desktop)
    const title=stopped?'已停止':failed?'部分操作未完成':limited?'请核对项目归属':u.pair?'项目同步结果':'统一结果'
    const result=projectReceipt({reports,progress,errors,out,claudeDone,done:done-claudeDone,restored,changes,
      codex:writeTargets(u,groups).some(a=>account(a.id)?.kind==='codex'),grouped,independent:groups.some(g=>g.unassigned)})
    return {title,warning:failed||limited||!!stopped,show:()=>modal(title,result,button('close','完成','check','btn primary'),true)}
  },{canStop:!!u.chosen.size})
}
// Only desktop:true includes the sidebar list, assignment and exclusion checks.
// A valid native project alone says nothing about the desktop's "Projects" view.
function projectReceipt({reports,progress,errors,out,claudeDone,done,restored,changes,codex,grouped,independent}){
  const records=[],lines=[]
  const note=(msg,style='')=>{
    records.push(msg)
    lines.push('<p class="'+style+'">'+esc(msg)+'</p>')
  }
  if(progress)note(progress,'info')
  if(codex)note('Codex · 已写入 '+done+' 条会话，'+(restored?'恢复 '+restored+' 条，':'')+'项目或归属变更 '+changes+' 项。','reportCounts')
  if(claudeDone)note('Claude Code · 已写入并回读 '+claudeDone+' 条本地会话。','reportCounts')
  if(reports.length){
    const full=reports.filter(r=>r.ok&&r.desktop).length
    const incomplete=reports.some(r=>!r.ok)
    const native=reports.some(r=>r.ok&&!r.desktop)
    const n=reports.reduce((s,x)=>s+x.verified,0),total=reports.reduce((s,x)=>s+x.expected,0)
    if(incomplete)note('有项目归属未通过。请保持目标账号退出，重新检测这些项目。','notice')
    if(native)note('仅原生索引通过，桌面归属未核验。请打开目标 Codex 完成初始化，退出后重新检测。','notice')
    const count=full+'/'+reports.length+' 个项目通过'
    if(full===reports.length){
      note('桌面归属已核验 · '+count+(total?'，'+n+'/'+total+' 条会话已归入预期项目。':''),'verified')
      note('请在 Codex 侧栏「项目」中查看。已归类的会话也可能同时显示在「最近」。')
    }else if(full)note('桌面归属已核验 · '+count)
    const targets=new Map()
    // A single target shared by dozens of projects belongs on the group
    // header. Keep exceptions visible first, including in long reports.
    const rank=r=>!r.ok?0:r.desktop?2:1
    for(const row of [...reports].sort((a,b)=>rank(a)-rank(b))){
      const status=!row.ok?'归属未通过':row.desktop?'桌面已核验':'仅原生索引'
      const number=row.expected?row.verified+'/'+row.expected+' 条':'空项目'
      records.push([row.name,row.account,number,status].join(' · '))
      const key=row.target||row.account
      if(!targets.has(key))targets.set(key,{name:row.account,cards:[]})
      targets.get(key).cards.push('<li><span>'+esc(row.name)+'</span><span>'+esc(number)+'</span>'+
        (rank(row)<2?'<b>'+status+'</b>':'')+'</li>')
    }
    for(const {name,cards} of targets.values()){
      lines.push('<section class="verifiedGroups"><h3>目标账号 · '+esc(name)+'</h3><ul>'+cards.join('')+'</ul></section>')
    }

  }
  if(independent&&done)note(grouped?'已选择的独立会话保留在项目外。':'本次仅同步独立会话，保留在项目外。')
  if(errors.length)note(errors.join('\n'),'notice')
  if(out.length)note(out.join('\n'),'reportHints')
  return '<div class="receipt">'+lines.join('')+'<details><summary>完整操作记录</summary><pre>'+
    esc(records.join('\n'))+'</pre></details></div>'
}
const unionActions={
  unify:()=>go('sync','','unified'),projectPlan:()=>openUnion('choose'),
  memberPlan:()=>openUnion('unified',showHidden),member:chooseMembers,toggleMembers:()=>chooseMembers(),
  hiddenMembers:()=>{showHidden=!showHidden;render();motion.enter($('.constellation'),25)},
  latestTransfer,
  unionReload:()=>openUnion(union.mode,union.hidden,true),
  unionBack:showUnion,unionReview:reviewUnion,unionRun:executeUnion,
  onlyProjects:()=>{
    union.loose=false
    for(const g of union.cx.projects)setGroup(g.id,amount(g)&&!g.unassigned)
    $('#unionQuery').value=''
    drawGroups()
  },
  unionSelect:()=>{
    const boxes=visibleChoices()
    const check=boxes.some(b=>!b.checked)
    for(const b of boxes)setGroup(b.value,check)
    countUnion()
  },
  unionUndo:run=>syncResult('undoUnified',{run},'正在撤销同步','撤销结果')
}
const manage={
  ...unionActions,
  pick,accountProjects:id=>syncFor(id,'projects'),fastSync:id=>syncFor(id,'all'),syncPreview:id=>syncFor(id,'preview'),syncUndo:id=>syncFor(id,'undo'),
  cxAll:()=>previewCodex(false,true),launchOnce:id=>launch(id,true),
  cxMaster:()=>state.codexAutoEnabled!==false&&savedPairs().length?saveMaster(false):cxStartupDialog(),
  cxDetails:cxStartupDialog,cxProjectRoute:i=>{
    const pair=savedPairs()[Number(i)]
    if(!pair)return notify('方向已变化，请刷新')
    fromId=pair.from.id;toId=pair.to.id
    return openUnion('pair',false,false,true)
  },cxResume:()=>saveMaster(true),cxManage:editDirections,
  cxFirst:()=>changeAuto(true,$('#autoFrom').value,$('#autoTo').value),
  cxReverse:()=>{const a=$('#autoFrom'),b=$('#autoTo');[a.value,b.value]=[b.value,a.value]},
  autoCX:()=>state.codexAuto?.[toId]?.includes(fromId)?changeAuto(false):modal('开启启动前同步','<p>从 Relay 启动「'+esc(account(toId).label)+'」前，自动拉取「'+esc(account(fromId).label)+'」中已同步会话的后续内容，包括工具记录。新会话仍需手动选择。分叉会话会跳过。</p>'+(state.codexAutoEnabled===false&&savedPairs().length?'<p class="desc">总开关已暂停。保存方向后请在右下角恢复。</p>':''),button('close','取消')+button('autoCXYes','开启','check','btn primary')),
  autoCXYes:()=>changeAuto(true),
  choose,prev:()=>cycle(-1),next:()=>cycle(1),accountSessions:id=>openSource(account(id)),
  toSync:()=>go('sync','','object'),closeWindow:id=>askWindow('closeWindow',id),restart:id=>askWindow('restart',id),
  openFiltered:()=>launch(matchingAccounts().filter(a=>!a.hidden).map(a=>a.id)),
  batchClose:()=>askWindow('batchClose'),confirmWindow,windowOnly:()=>confirmWindow('windowOnly'),
  ...Object.fromEntries(['up','down','first','restore'].map(op=>[op,id=>arrange(op,id)])),
hide:id=>modal('隐藏 '+account(id).label,'<p>从切换栏和批量启动列表中隐藏。保留账号文件、历史、Claude 的原有同步范围。可在管理页恢复。</p>',button('close','取消')+button('confirmHide','隐藏账号','archive','btn primary',id)),
  confirmHide:id=>arrange('hide',id),syncMode:id=>{if(syncMode===id)return;const line=marker('.syncBody .tabs .on');motion.leave($('.syncBody'));syncMode=id;render();line();motion.enter($('.syncGrid'),54)},
  swap:()=>{[fromId,toId]=[toId,fromId];render();syncChange(true)},newCx:()=>{edit('');kindFields('codex')},
  clAsk:claudeConfirm,
  recheck:async()=>{
    const rev=revision
    const res=await request('codexPreview',{source:plan.source,target:plan.target})
    if(rev!==revision)return
    plan.rows=res.rows;plan.locked=res.locked
    plan.selected=new Set(res.rows.filter(r=>ready(r)&&plan.selected.has(r.id)).map(r=>r.id))
    selectCopies()
    if(plan.locked)notify('目标账号仍在运行，请退出后重试。')
  },
  cxPlan:()=>previewCodex(),cxUndoAsk:()=>previewCodex(true),cxBack:selectCopies,cxCheck:confirmCopies,cxStart:copyThreads,stopSync:tasks.stop,activity:tasks.open,minimizeTask:closeDialog,dismissTask:tasks.dismiss,

  cxUndo:()=>syncResult('codexUndo',{target:plan.target,batch:plan.last},'正在撤销同步','撤销结果'),
  togglePlan:()=>{
    const boxes=[...document.querySelectorAll('#cxList input:enabled')]
    const check=boxes.some(b=>!b.checked)
    for(const b of boxes){b.checked=check;plan.selected[check?'add':'delete'](b.value)}
    updatePlan()
  }
}

function indexErrors(){
  const raw=state.issues
  const fragments=[],other=[]
  for(const line of raw){
    const m=/^有一条 Claude 记录暂不可读 · (.+)$/.exec(line)
    if(m)fragments.push(m[1])
    else other.push(line)
  }
  const claude=fragments.length?'<details><summary>'+fragments.length+' 条 Claude 记录暂不可读</summary><pre>'+esc(fragments.join('\n'))+'</pre></details>':''
  modal('索引不完整','<p class="desc">有些本地内容暂时无法读取，显示的数量可能偏少。</p><div class="indexReasons">'+
    other.map(item=>'<p>'+esc(item)+'</p>').join('')+claude+'</div>',
    button('close','关闭')+button('retryIndex','重新读取','refresh-cw','btn primary'))
}
async function retryIndex(){
  const rev=revision
  await load(true)
  if(rev!==revision)return
  if(state.issues.length)indexErrors()
  else{closeDialog();notify('本地索引已更新')}
}
function events(rows){
  return rows.slice(0,100).map(e=>'<div class="logrow">'+icon('history')+'<div class="grow"><b>'+esc(e.title)+'</b><p class="desc">'+esc(e.info)+'</p></div><small title="'+fullTime(e.time)+'">'+fullTime(e.time)+'</small></div>').join('')||empty('暂无操作记录')
}
async function journal(){
  const rev=modal('操作记录',spinner,button('settings','返回设置','chevron-left'),true)
  const rows=await request('journal')
  if(revision===rev)$('.dlgbody').innerHTML='<p class="desc">本机最近 100 次操作</p>'+events(rows)
}
function updateSpace(dir=0){
  const all=visible()
  const get=a=>a&&{id:a.id,kind:a.kind,number:serial(all.indexOf(a)+1),running:a.running,count:a.count,notes:state.notes.filter(n=>n.kind===a.kind).length}
  let a=active(),b=null
  if(page==='accounts'&&account(picked)&&!account(picked).hidden)a=account(picked)
  if(page==='sync'){
    if(syncMode==='object'){a=account(fromId)||a;b=account(toId)}
    else a=members()[0]||a
  }
  if((page==='sessions'||page==='memory')&&vendors[filter]){
    a=account(scope)||all.find(x=>x.kind===filter)||a
  }
  document.body.dataset.provider=a?.kind||'claude'
  const face=get(a)
  if(face&&page==='sync'&&syncMode==='unified'){
    const current=members()
    if(new Set(current.map(a=>a.kind)).size>1)face.kind='sync'
    face.group=true
    face.number=serial(current.length)
    face.running=current.some(x=>x.running)
  }
  motion.view(page,face,get(b),dir)
}
function render(animate=false){
  const scroll=$('.channels')?.scrollTop||0
  shell()
  const screen=page==='home'?home:page==='accounts'?manager:page==='sync'?syncPage:listPage
  $('#main').innerHTML=screen()
  if(page==='sync'||clearMemberWires)bindMemberWires()
  if($('#list'))drawList()
  if($('.chosen')){
    if(scroll)$('.channels').scrollTop=scroll
    if(document.body.classList.contains('starting'))requestAnimationFrame(revealChoice)
    else revealChoice()
  }
  if(page!=='home'){
    const en={accounts:'PROFILES',sessions:'SESSIONS',memory:'MEMORY',sync:'SYNC'}
    const title=$('.section-title h1')
    title.insertAdjacentHTML('beforeend','<span class="subname">'+en[page]+'</span>')
    title.insertAdjacentHTML('afterbegin','<button id="dock" data-action="nav" data-id="home" title="返回中枢" aria-label="返回中枢">'+icon('chevron-left')+'</button>')
  }
  updateSpace()
  if(animate)motion.enter($('#main'),64)
}

function refreshView(){
  // A read completing in the background must not reset the user's position or IME.
  const el=document.activeElement
  const editing=el===document.getElementById('query')
  const key=editing?[el.selectionStart,el.selectionEnd,el.selectionDirection]:null
  const root=el.closest('#main,#footer')
  const tracked=scrollState()
  render(!nav.children.length)
  returnScroll(tracked)
  if(editing&&$('#query')){
    $('#query').focus({preventScroll:true})
    $('#query').setSelectionRange(...key)
  }else if(root&&el.dataset.action){
    const peer=[...root.querySelectorAll('[data-action]')].find(b=>b.dataset.action===el.dataset.action&&b.dataset.id===el.dataset.id)
    peer?.focus({preventScroll:true})
  }
}
// Prepare the actual first page during the file scan. These surfaces are
// inert until the full state arrives. Skip still exposes the loading status.
let prefetched
const shellKey=data=>JSON.stringify([data.codexAuto??{},data.accounts.map(a=>[a.kind,a.id,a.label,!!a.hidden,!!a.running])])
function initialId(){return visible().find(a=>a.running)?.id||visible()[0]?.id}
firstAccounts.then(data=>{
  if(!data||state||!document.body.classList.contains('starting')||!data.accounts.some(a=>!a.hidden))return
  const old=selected
  try{
    state={...data,accounts:data.accounts.map(a=>({...a,count:0})),issues:[]}
    selected=old||initialId()
    shell()
    const main=$('#main')
    main.insertAdjacentHTML('beforeend',home())
    document.body.classList.add('prefilling')
    for(const el of [main,$('header'),$('#footer')])el.inert=true
    const opening=active()
    if(opening)motion.primeAccount({id:opening.id,kind:opening.kind,running:opening.running,
      number:serial(visible().indexOf(opening)+1),count:'…',notes:0})
    prefetched=shellKey(state)
    requestAnimationFrame(()=>{if(prefetched&&document.body.classList.contains('starting'))revealChoice()})
  }finally{selected=old;state=undefined}
})
async function load(force=false,first=false){
  const epoch=++readEpoch
  const data=await (first?initial:request('state',{force}))
  if(epoch!==readEpoch)return
  if(data instanceof Error)throw data
  if(data.build!=='14.1.0')throw Error('请退出旧版 Relay，再从项目目录运行 Relay.cmd。')
  state=data
  if(!selected)selected=initialId()
  const reuse=first&&prefetched&&prefetched===shellKey(data)&&document.body.classList.contains('starting')
  document.body.classList.remove('prefilling')
  prefetched=null
  if(reuse){
    $('#main>.empty')?.remove()
    shell()
    const count=$('.spec [data-action=accountSessions]')
    count.lastChild.textContent=active().count.toLocaleString()+' 条会话'
    updateSpace()
  }else refreshView()
}
function edit(id){
  const a=account(id),kind=a?.kind||(vendors[filter]?filter:active()?.kind||'claude')
  modal(a?'修改账号名':'添加账号','<form class="stack" id="edit"><input type="hidden" id="accountId" value="'+esc(id)+'"><input type="hidden" id="kind" value="'+kind+'"><div id="kindSelector"></div><label class="stack" style="gap:7px">账号名称<input id="label" maxlength="36" required placeholder="例如 工作账号" value="'+esc(a?.label)+'"></label><div id="help" class="stack"></div></form>',
    button('close','取消')+'<button form="edit" class="btn primary">'+(a?'保存':'创建账号')+'</button>')
  kindFields(kind)
  $('#label').focus()
}
function kindFields(kind){
  $('#kind').value=kind
  if($('#accountId').value)return
  $('#kindSelector').innerHTML=tabs(vendors,kind,'kind')
  $('#help').innerHTML=kind==='claude'?'<div class="info">创建独立的 Claude 桌面窗口。首次使用请登录，在 Code 中新建一条会话后退出，再打开即可同步。</div>':
    '<label class="check"><input type="checkbox" id="inherit" checked>继承默认 Codex 全局规则、记忆摘要及当前项目记忆</label><div class="info">创建独立的 Codex 登录目录。首次打开后请在新窗口登录。勾选后，新账号的 AGENTS.md 会指引 Codex 按项目路径读取已有记忆。可在「同步」里选择要同步的对话。</div>'
}


function settings(){
  const pairs=savedPairs().length
  modal('设置','<div class="preferences"><h3>启动前同步</h3>'+
    '<div class="pref"><b>'+marksFor('claude')+'Claude</b>'+toggle()+'<p>打开已关闭的窗口前，合并本机 Code 会话。</p></div>'+
    '<div class="pref"><b>'+marksFor('codex')+'Codex</b>'+cxMaster()+'<p>按已保存的方向更新同步过的会话。</p>'+button('cxDetails',pairs?'管理方向 · '+pairs:'设置方向','sliders-horizontal','link')+'</div>'+
    '<div class="optionGroup">'+button('nav','同步与撤销','refresh-cw','menuitem','sync')+button('journal','操作记录','history','menuitem')+button('replay','重播开场','circle-play','menuitem')+'</div>'+
    '<details><summary>本地数据与登录</summary><p>Relay 仅在本机读取索引。Claude 和 Codex 在各自的应用中登录，账号间不复制登录文件。跨账号前请检查共享内容。旧快捷方式沿用原脚本。</p></details>'+
    '<small>索引更新于 '+fullTime(state.stamp)+' · Relay 14.1.0</small></div>')
}
const quick=finder({dialog,modal,searchField,button,ib,icon,esc,empty,marksFor,sessionRow,noteRow,
  getState:()=>state,sessionProjects,projectOf,projectName,noteName,vendors})
function bubbles(rows){
  return rows.map(([role,text])=>'<div class="bubble '+(role==='user'?'user':'')+'"><b>'+(role==='user'?'你':'助手')+'</b>'+esc(text)+'</div>').join('')
}
async function showChat(id,cursor=0){
  const c=chat(id)
  if(!cursor)modal(c.title,spinner,'',true)
  const rev=revision
  const data=await request('read',{id,cursor})
  if(rev!==revision)return
  const earlier=data.cursor?button('earlier','加载更早消息','','btn pager',id):''
  const body=$('.dlgbody')
  if(cursor){
    const before=body.scrollHeight
    $('#earlier').innerHTML=earlier
    $('#messages').insertAdjacentHTML('afterbegin',bubbles(data.rows))
    body.scrollTop=body.scrollHeight-before
  }else{
    const p=state.projects[c.project]
    const source=c.kind==='codex'?'Codex · '+account(c.account).label:'Claude Code · 共享记录'
    body.innerHTML='<div class="between"><div class="row">'+logo(c.kind,'sm')+'<b>'+esc(source)+'</b></div><small>'+fullTime(c.updated)+'</small></div><p class="desc">'+esc(p.path)+'</p><div id="earlier">'+earlier+'</div><div id="messages" style="margin-top:16px">'+(bubbles(data.rows)||empty('没有可读的本地对话正文'))+'</div>'
    $('.dlgfoot').innerHTML=(c.parent&&chat(c.parent)?button('chat','来源会话','reply','btn',c.parent):'')+button('projectGo','所在项目','folder','btn',projectOf(c))+'<div class="grow"></div>'+
      (c.kind==='codex'&&!c.missing&&data.rows.length?button('resume','恢复原会话','square-terminal','btn',id):'')+button('handoff','接续对话','arrow-right','btn primary',id)
    body.scrollTop=body.scrollHeight
  }
  if($('#earlier button'))$('#earlier button').dataset.cursor=data.cursor
}
function readable(text){
  // Plain text only. Inline Markdown cannot run scripts, load images or fetch URLs.
  const rows=[]
  let fence='',block=[]
  const inline=t=>esc(t).replace(/\x60([^\x60]+)\x60/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
  const flush=()=>{rows.push('<pre>'+esc(block.join('\n'))+'</pre>');block=[]}
  for(const line of text.split(/\r?\n/)){
    const mark=line.match(/^\s*(\x60{3,}|~{3,})/)
    if(fence){
      if(line.trimStart().startsWith(fence)){flush();fence=''}
      else block.push(line)
      continue
    }
    if(mark){fence=mark[1];continue}
    const title=line.match(/^(#{1,6})\s+(.+)/),bullet=line.match(/^\s*([-+*]|\d+\.)\s+(.+)/)
    if(title)rows.push('<h3 class="level'+title[1].length+'">'+inline(title[2])+'</h3>')
    else if(bullet)rows.push('<p class="bullet"><b>'+(bullet[1].length===1?'▪':bullet[1])+'</b>'+inline(bullet[2])+'</p>')
    else if(line.trim()==='---')rows.push('<hr>')
    else if(line.trim())rows.push('<p>'+inline(line)+'</p>')
  }
  if(fence)flush()
  return rows.join('')
}
async function showNote(id){
  const n=note(id)
  if(page==='memory'){
    const ix=docs.findIndex(m=>m.id===id)
    if(ix!==-1)selectFile(ix)
  }
  const rev=modal(noteName(n),spinner,'',true)
  const data=await request('note',{id})
  if(revision!==rev)return
  $('.dlgbody').innerHTML='<div class="between"><b class="row">'+marksFor(n.kind)+types[category(n)]+'</b><small>'+fullTime(n.updated)+'</small></div><p class="desc">'+esc(n.path)+'</p><article class="readable">'+readable(data.text)+'</article><pre id="noteText" hidden></pre>'
  $('#noteText').textContent=data.text
  $('.dlgfoot').innerHTML=button('readMode','查看原文','file-text')+button('copyNote','复制内容','copy','btn primary')
}


function targetOptions(c){
  const candidates=visible().sort((a,b)=>Number(a.id===c.account)-Number(b.id===c.account))
  return '<option disabled selected value="">选择目标账号</option>'+candidates.map(a=>'<option value="'+esc(a.id)+'">'+vendors[a.kind]+' · '+esc(a.label)+(a.id===c.account?'（来源）':'')+'</option>').join('')
}
let handoffChoice
function handoff(id,restore=false){
  const c=chat(id),p=state.projects[c.project]
  const group=(title,notes,scope)=>notes.length?'<div class="stack" style="gap:7px"><div class="between"><b>'+title+' · '+notes.length+'</b>'+button('chooseNotes','全选 / 清空','','link',scope)+'</div><div class="checklist">'+notes.map(n=>{
    const checked=scope==='project'&&/^(memory|agents|claude)\.md$/i.test(n.name)
    return '<label class="check" title="'+esc(n.path)+'"><input type="checkbox" data-scope="'+scope+'" value="'+n.id+'" '+(checked?'checked':'')+'>'+logo(n.kind,'xs')+'<span class="cut">'+esc(n.name)+'</span><small class="cut">'+esc(n.origin)+'</small></label>'
  }).join('')+'</div></div>':''
  modal('接续对话','<div class="stack"><div class="info"><b>'+esc(c.title)+'</b><br>'+esc(p.path)+'</div><label class="between">目标账号<select id="target">'+targetOptions(c)+'</select></label><label class="between">对话范围<select id="amount"><option value="8">最近 8 条消息</option><option value="24" selected>最近 24 条消息</option><option value="64">最近 64 条消息</option><option value="-1">全部可读消息</option><option value="0">只带记忆</option></select></label>'+
    group('项目记忆',state.notes.filter(n=>n.project===p.id&&category(n)!=='skills'),'project')+
    group('全局记忆',state.notes.filter(n=>!n.project&&category(n)!=='skills'),'global')+'<small>只读取选中的本地资料，下一步可以删改内容。历史中的工具输出、附件与内部推理不会单独导入。</small></div>',
    button('chat','返回','','btn',id)+button('prepare','预览接续内容','arrow-right','btn primary',id),true)
  if(c.missing)$('#amount').value='0'
  if(restore&&handoffChoice?.id===id){
    $('#target').value=handoffChoice.target
    $('#amount').value=handoffChoice.limit
    for(const el of dialog.querySelectorAll('[data-scope]'))el.checked=handoffChoice.notes.includes(el.value)
  }
  dialog.querySelector('[data-action=prepare]').disabled=!$('#target').value
}
async function prepare(id){
  const target=$('#target').value,a=account(target),rev=revision
  const notes=[...dialog.querySelectorAll('input[data-scope]:checked')].map(e=>e.value)
  if(!a){notify('请选择目标账号',true);return}
  handoffChoice={id,target,notes,limit:$('#amount').value}
  const data=await request('context',{id,notes,limit:handoffChoice.limit})
  if(rev!==revision)return
  const term=a.kind==='codex'&&a.logged
  modal('接续到 '+vendors[a.kind]+' · '+a.label,'<div class="stack"><div class="info">请核对内容，移除敏感信息。复制后，在目标桌面窗口的对应项目中新建对话，按 Ctrl + V 粘贴。'+(term?' 也可直接在 Codex 终端接续，历史会作为新会话的上下文，等待你输入下一条指令。':'')+'</div><textarea id="context" rows="14" spellcheck="false"></textarea><small id="length"></small></div>',
    button('reselect','重新选择','','btn',id)+'<div class="grow"></div>'+button('copyOpen','复制并打开','copy',term?'btn':'btn primary',target)+(term?button('seed','在终端接续','square-terminal','btn primary',id):''),true)
  $('#context').value=data.text
  $('#context').dataset.target=target
  $('#context').dataset.more=data.more?'1':''
  updateLength()
}
function updateLength(){
  const len=$('#context').value.length
  $('#length').textContent='已选内容 '+len.toLocaleString()+' 字符'+($('#context').dataset.more?' · 未包含更早消息':'')+(len>100000?' · 建议减少消息或记忆，终端接续上限 100,000 字符':'')
}

function launch(id,skipSync=false){
  if(tasks.busy)return notify('请等当前操作结束后再打开窗口。')
  if(dialog.open)closeDialog()
  return tasks.run('正在打开窗口',async job=>{
    const targets=Array.isArray(id)?{ids:id}:id==='all'?{ids:visible().map(a=>a.id)}:{id}
    job.update(targets.ids?'正在打开 '+targets.ids.length+' 个账号…':account(id)?.label||'正在打开所选窗口…')
    const res=await request('launch',{...targets,skipSync:skipSync===true})
    let details=res.details,warning=/失败|出错/.test(details)||!!res.notice?.length
    try{await load(true)}catch(e){warning=true;details+='\n刷新状态失败 · '+e.message}
    const title=warning?'请查看窗口启动结果':res.details==='已切换窗口'?res.details:'已请求打开窗口'
    return {title,brief:!warning,warning,show:()=>modal('打开窗口','<pre>'+esc(details)+'</pre>',button('close','完成'))}
  },{compact:true})
}
function openSource(a){
  go('sessions','',a.kind,a.kind==='codex'?a.id:'')
}
const handlers={
  close:closeDialog,brand:()=>page==='home'?motion.replay():go('home'),
  replay:()=>{closeDialog();go('home');motion.replay()},
  ...manage,overview,
  expand:()=>motion.expand(),reset:()=>motion.reset(),
  layer:id=>id==='profile'?accountInfo(active().id):id==='sessions'?openSource(active()):go('memory','',active().kind),
  view:id=>{if(view===id)return;const line=marker('.strip-head .picked');view=id;$('.strip').innerHTML=strip();line()},
  stat:id=>go(id==='running'?'accounts':id==='chats'?'sessions':id,'',id==='running'?'running':'all'),
  day:id=>go('sessions','','all','',id),clearDay:()=>{day='';render()},
  settings,journal,indexErrors,retryIndex,search:quick.search,moreHits:quick.moreHits,backToHits:quick.back,account:accountInfo,add:()=>edit(''),rename:edit,kind:kindFields,
  retryStartup:()=>location.reload(),
  refresh:async()=>{await load(true);notify('本地索引已刷新')},

  auto:async()=>{
    const value=!state.sync,rev=revision
    await request('auto',{value})
    state.sync=value
    footerMarkup=undefined
    for(const el of document.querySelectorAll('[data-action=auto]')){
      el.classList.toggle('on',value)
      el.setAttribute('aria-checked',String(value))
    }
    if(revision===rev)notify(value?'已开启 Claude 启动前同步':'已关闭 Claude 启动前同步')
  },
  filter:id=>{
    if(id===filter)return
    const line=marker('.filters .tabs .on')
    const shift=page==='accounts'?profiles():null
    if(page==='sessions')motion.leave($('.list'))
    filter=id;scope='';limit=45
    if(page!=='memory')project=''
    if(page==='memory'){fileId='';directoryPage=0}
    render()
    line();shift?.()
    if(page==='sessions')motion.enter($('.list'),52)
  },
  project:id=>{
    if(id===project)return
    const move=marker('.projectlist .on',true)
    motion.leave($('.list'))
    project=id;limit=45;drawList();move();motion.enter($('.list'),48);$('#main').scrollTop=0
  },
  layout:id=>{
    if(id===mode)return
    const line=marker('.switchView .on')
    mode=id;drawList();line();motion.enter($('.list'),10)
  },
  category:id=>descend(currentDir.children.get(id),kinds.indexOf(id)),
  branch:id=>descend(entries[Number(id)],Number(id)),
  ascend,crumb:id=>browse(Number(id)),
  allDocs:()=>{flatten=true;fileId='';libraryPage()},
  dirPage:id=>{
    const pages=Math.ceil(entries.length/directorySize)
    directoryPage=(directoryPage+Number(id)+pages)%pages
    libraryPage()
    if(innerWidth<800)$('.directories')?.scrollIntoView({block:'nearest'})
  },
  pickFile:id=>Number(id)===fileIndex?showNote(fileId):selectFile(Number(id)),
  docPrev:()=>selectFile(fileIndex-1),docNext:()=>selectFile(fileIndex+1),
  pagePrev:()=>flipPage(-1),pageNext:()=>flipPage(1),
  openCurrent:()=>showNote(fileId),
  resetLibrary:()=>{resetTrail();filter='all';query='';project='';render(true)},
  readMode:(_,b)=>{
    const raw=$('#noteText')
    raw.hidden=!raw.hidden;$('.readable').hidden=!raw.hidden
    b.innerHTML=icon(raw.hidden?'file-text':'book-open')+(raw.hidden?'查看原文':'阅读模式')
    $('.dlgbody').scrollTop=0
  },
  projectGo:id=>go('sessions',id),memProject:id=>go('memory',id),

  more:()=>{
    const scroll=$('.treeScroll')||$('.list'),top=scroll.scrollTop
    limit+=60;drawList()
    ;($('.treeScroll')||$('.list')).scrollTop=top
  },chat:id=>showChat(id),earlier:(id,b)=>showChat(id,Number(b.dataset.cursor)),
  note:showNote,copyNote:async()=>{await navigator.clipboard.writeText($('#noteText').textContent);notify('已复制记忆内容')},
  launch,folder:id=>request('folder',{id}),preview:()=>runSync('preview'),sync:()=>runSync('sync'),undo:()=>runSync('undo'),
  undoAsk:()=>modal('撤销上次 Claude 同步','<p>请先完全退出涉及的 Claude 窗口，包括托盘。撤销会还原上次同步的文件，保留此后修改过的记录。</p>',button('close','取消')+button('undo','确认撤销','undo-2','btn primary')),
  handoff:id=>handoff(id),reselect:id=>handoff(id,true),prepare,
  chooseNotes:scope=>{
    const fields=[...dialog.querySelectorAll('input[data-scope="'+scope+'"]')]
    const choose=fields.some(f=>!f.checked)
    fields.forEach(f=>f.checked=choose)
  },
  copyOpen:async target=>{
    const text=$('#context').value
    if(!text.trim())throw Error('接续内容不能为空')
    await navigator.clipboard.writeText(text)
    await launch(target)
    notify('已复制，请在目标项目的新对话中按 Ctrl + V 粘贴。')
  },
  resume:async id=>{
    const rev=revision
    await request('resume',{id,account:chat(id).account})
    if(rev===revision)closeDialog()
    notify('已启动来源账号的 Codex 终端。避免同时写入同一会话。')
  },
  seed:async id=>{
    const text=$('#context').value,account=$('#context').dataset.target,rev=revision
    notify('正在为目标账号建立新会话…')
    await request('seed',{id,account,text})
    if(rev===revision)closeDialog()
    notify('已将上下文交给 Codex 终端，等待输入。')
    await load(true)
  }
}
document.addEventListener('click',async e=>{
  if(e.target.closest('.terminal')){
    const selector=e.target.closest('label').querySelector('select')
    if(selector.showPicker){e.preventDefault();try{selector.showPicker()}catch{selector.focus()}}
    else selector.focus()
    return
  }
  if(e.target.closest('.profileName')){pick(e.target.closest('.profileName').dataset.id);return}
  const b=e.target.closest('[data-action]')

  if(!b||b.disabled||b.hasAttribute('aria-busy')||(!state&&!['refresh','retryStartup'].includes(b.dataset.action)))return
  const action=b.dataset.action
  const result=quick.capture(b)
  try{
    const pending=action==='nav'?(b.parentElement===nav?visit(b.dataset.id):go(b.dataset.id)):handlers[action](b.dataset.id,b)
    quick.remember(result)
    if(pending?.then){
      b.setAttribute('aria-busy','true')
      await pending
    }
  }catch(err){showError(err)}
  finally{
    b.removeAttribute('aria-busy')
    b.classList.remove('working')
    if(usingKeys&&!dialog.open&&['nav','filter','project','layout','syncMode','swap','dirPage'].includes(action)&&
        (document.activeElement===document.body||!document.activeElement)){
      const peer=[...document.querySelectorAll('[data-action="'+action+'"]')].find(el=>el.dataset.id===b.dataset.id)
      peer?.focus({preventScroll:true})
    }
  }
})
document.addEventListener('submit',async e=>{
  e.preventDefault()
  const b=$('button[form=edit]')
  if(!b||b.disabled||!state)return

  const kind=$('#kind').value,label=$('#label').value.trim(),id=$('#accountId').value,rev=revision
  if(!label){$('#label').focus();return notify('请输入账号名称',true)}
  b.disabled=true
  try{
    await request('edit',{kind,label,id,inherit:!!$('#inherit')?.checked})
    await load(true)
    if(rev!==revision)return
    go('accounts','',kind)
    notify(id?'账号名称已更新':'账号已创建。打开新窗口完成登录。')
  }catch(err){showError(err)}
  finally{b.disabled=false}
})
document.addEventListener('change',e=>{
  if(e.target.matches('.closeChoice'))updateCloseChoice()
  if(e.target.id==='restoreUndone'){
    union.restore=e.target.checked
    openUnion(union.mode,false,true).catch(showError)
    return
  }
  if(e.target.id==='expandProjects')union.expand=e.target.checked
  if(e.target.closest('#unionList')){
    const input=e.target
    if(input.matches('.sessionChoice')){
      union.checked[input.checked?'add':'delete'](input.value)
      const id=input.closest('.sessionChoices').dataset.group
      const picked=union.cx.projects.find(g=>g.id===id).sessions.some(c=>union.checked.has(c.id))
      union.chosen[picked?'add':'delete'](id)
    }else setGroup(input.value,input.checked)
    countUnion()
  }
  if(e.target.id==='autoFrom'||e.target.id==='autoTo'){
    const other=e.target.id==='autoFrom'?$('#autoTo'):$('#autoFrom')
    if(other.value===e.target.value)other.value=cxAccounts().find(a=>a.id!==e.target.value).id
  }
  if(e.target.id==='fromId'){if(e.target.value===toId)toId=fromId;fromId=e.target.value;render();syncChange()}
  if(e.target.id==='toId'){toId=e.target.value;render();syncChange()}
  if(e.target.closest('#cxList')){plan.selected[e.target.checked?'add':'delete'](e.target.value);updatePlan()}
  if(e.target.id==='scope'){project=e.target.value;resetTrail(!!project);libraryPage()}
  if(e.target.id==='source'){scope=e.target.value;project='';limit=45;drawList();updateSpace()}
  if(e.target.id==='target')dialog.querySelector('[data-action=prepare]').disabled=!e.target.value
})
document.addEventListener('input',e=>{
  if(e.target.id==='unionQuery')drawGroups()
  if(e.target.id==='cxQuery')showCopies()
  if(e.target.id==='query'){
    const shift=page==='accounts'?profiles():null
    query=e.target.value;limit=45
    if(page==='memory')return libraryPage(true)
    drawList()
    if(shift){shift();updateSpace()}
    else if(page==='sessions')pageRows($('.list'))
  }
  if(e.target.id==='quick')quick.input(e.target.value)
  if(e.target.id==='context')updateLength()
})
dialog.addEventListener('cancel',e=>{e.preventDefault();closeDialog()})
dialog.addEventListener('click',e=>{
  if(e.target!==dialog)return
  const r=dialog.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeDialog()
})
document.addEventListener('keydown',e=>{
  if(dialog.open&&e.altKey&&e.key==='ArrowLeft'&&quick.back()){e.preventDefault();return}
  if(e.key==='Escape'&&dialog.open&&!e.isComposing){e.preventDefault();closeDialog();return}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&state&&!dialog.open){e.preventDefault();quick.search()}
  if(e.target.id==='quick')return quick.key(e)
  if(page==='memory'&&!dialog.open&&!e.isComposing){
    if((e.key==='Escape'||(e.key==='Backspace'&&!/^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName)))&&ascend()){
      e.preventDefault();return
    }
    if(folderKeys(e))return
  }
  if(page==='memory'&&!dialog.open&&docs.length&&!/^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName)&&!e.altKey&&!e.ctrlKey&&!e.metaKey){
    const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-1,ArrowDown:1}[e.key]
    if(delta){
      e.preventDefault();selectFile(fileIndex+delta)
      if(e.target.closest('.archive'))$('.selected [data-action=pickFile]')?.focus({preventScroll:true})
      return
    }
    if(e.key==='Enter'&&e.target.tagName!=='BUTTON'){e.preventDefault();showNote(fileId).catch(showError);return}
  }
  if(e.key==='Escape'&&state)return page==='home'?motion.reset():go('home')
  if(!state||dialog.open||page!=='home'||e.altKey||e.ctrlKey||e.metaKey)return
  const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-1,ArrowDown:1}[e.key]
  if(step){
    e.preventDefault()
    document.activeElement.blur();if(active())cycle(step)
  }else if(/^[1-9]$/.test(e.key))choose(visible()[Number(e.key)-1]?.id)
  else if(e.key==='Enter'&&!e.repeat&&(e.target.tagName!=='BUTTON'||e.target.matches('.channel'))){e.preventDefault();$('.activate')?.click()}
  
})
load(false,true).catch(e=>{
  document.body.classList.remove('prefilling')
  $('#main').innerHTML='<div class="stack">'+empty(e.message)+button('retryStartup','重新加载','refresh-cw')+'</div>'
  motion.finish()
})
setInterval(async()=>{
  if(loading||tasks.busy||!state||document.body.classList.contains('starting')||document.hidden||dialog.open||document.querySelector('[aria-busy=true]')||document.activeElement.tagName==='INPUT')return
  loading=true
  try{
    if(!['home','accounts'].includes(page))return
    const epoch=readEpoch
    const source=state
    const packet=await request('state',{ifRevision:source.revision})
    if(packet.partial&&(source!==state||packet.revision!==source.revision))return
    const next=packet.partial?{...source,...packet}:packet
    if(epoch===readEpoch&&!tasks.busy&&!dialog.open&&!document.querySelector('[aria-busy=true]')&&['home','accounts'].includes(page)){
      const changed=JSON.stringify(state.accounts)!==JSON.stringify(next.accounts)||state.sync!==next.sync||state.codexAutoEnabled!==next.codexAutoEnabled||JSON.stringify(state.codexAuto)!==JSON.stringify(next.codexAuto)||
        JSON.stringify(state.issues)!==JSON.stringify(next.issues)||JSON.stringify(state.memoryStats)!==JSON.stringify(next.memoryStats)
      state=next
      if(changed)refreshView()
    }
  }catch(e){notify(e.message,true)}
  finally{loading=false}
},3000)


setInterval(()=>{if(!document.hidden)request('ping').catch(()=>notify('本地服务已断开，请重新打开 Relay。',true))},300000)
