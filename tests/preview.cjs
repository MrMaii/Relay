// The preview serves only ui/ assets. Every API response is local to this process.
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const root = path.join(__dirname, '..')
const build = fs.readFileSync(path.join(root, 'relay.py'), 'utf8').match(/^BUILD\s*=\s*['"]([^'"]+)/m)[1]
const mime = {html:'text/html', js:'text/javascript', css:'text/css', svg:'image/svg+xml',
  woff2:'font/woff2', png:'image/png', webp:'image/webp', jpg:'image/jpeg'}

function fixtures() {
  const stamp = Math.floor(Date.now()/1000)
  const accounts = [
    ['studio', 'codex', '设计工作室'], ['lab', 'codex', '开发组'],
    ['draft', 'claude', '创意组'], ['edit', 'claude', '编辑部'],
  ].map(([id,kind,label]) => ({id,kind,label,logged:true,main:id==='studio'||id==='draft',
    running:id==='lab',folder:'demo/'+id,home:'demo/'+id,identity:'DEMO · '+id}))
  const projects = Object.fromEntries(['Prism','Interface','Atlas','Inbox'].map((name,i) =>
    [name, {id:name, name, path:'demo/'+name, updated:stamp-i*80, count:1, notes:1}]))
  const workspaces = {
    light:{id:'light',name:'光学实验室',roots:['demo/Prism','demo/Interface']},
    atlas:{id:'atlas',name:'设计图鉴',roots:['demo/Atlas']},
  }
  const chats = [
    ['studio','Prism','棱镜折射与光线采样','light'],
    ['studio','Interface','重绘侧栏图标','light','c0'],
    ['studio','Prism','比较照明方案','light','c0'],
    ['studio','Atlas','设计图鉴的目录结构','atlas'],
    ['studio','Atlas','增补版式规范','atlas'],
    ['studio','Inbox','未归档的灵感'],
    ['lab','Inbox','本地工作笔记'],
    ['draft','Atlas','工作室月报'],
    ['edit','Interface','校对界面文案'],
  ].map(([account,project,title,workspace,parent],i) => ({account,project,title,workspace,parent,
    id:'c'+i,kind:accounts.find(a=>a.id===account).kind,updated:stamp-i*410}))
  const notes = [
    ['project','Prism/optics/玻璃参数.md','Prism'], ['project','Prism/optics/采样记录.md','Prism'],
    ['project','Atlas/文档索引.md','Atlas'], ['global','.claude/CLAUDE.md'],
    ['default','memories/MEMORY.md'], ['skills','skills/lighting/SKILL.md','','lighting'],
    ['agents','Interface/AGENTS.md','Interface'],
  ].map(([category,file,project='',skill],i) => ({category,project,skill,id:'n'+i,origin:'演示档案',
    path:'demo/'+file,name:path.basename(file),kind:category==='global'?'claude':'codex',
    updated:stamp-i*100,size:2048+i*63}))
  return {build,accounts,chats,projects,workspaces,notes,stamp,sync:false,issues:[],events:[],
    backups:0,codexAuto:{lab:['studio']},codexAutoEnabled:true,memoryStats:{files:1,projects:1}}
}

function mock(data) {
  const account = id=>data.accounts.find(a=>a.id===id)
  let plan, run = 0
  const details = '模拟环境 · 只影响当前预览'
  return function api(r) {
    const a = account(r.id)
    switch (r.op) {
      case 'journal': return data.events
      case 'state':
        for (const row of data.accounts) row.count=data.chats.filter(c=>c.account===row.id).length
        return data
      case 'read': return {rows:[['user','请整理本次设计。'],['assistant','先核对项目与素材清单。']],cursor:0}
      case 'note': return {text:'# 演示档案\n\n保留原始设计记录。\n\n- 玻璃厚度\n- 折射角度'}
      case 'context': return {text:'演示用接续文字'}
      case 'closeWindow': a.running=false; break
      case 'launch': case 'restart':
        for (const row of data.accounts) if (!row.hidden&&(r.ids?r.ids.includes(row.id):[row.id,row.kind,'all'].includes(r.id))) row.running=true
        break
      case 'auto': data.sync=r.value; break
      case 'codexAutoEnabled': data.codexAutoEnabled=r.value; break
      case 'codexAuto': data.codexAuto[r.target]=r.value?[r.source]:[]; break
      case 'edit':
        if (a) a.label=r.label
        else data.accounts.push({id:'demo'+data.accounts.length,kind:r.kind,label:r.label,folder:'demo'})
        break
      case 'arrange': a.hidden=r.action==='hide'; break
      case 'preview': return {details:'模拟 Claude 账号 · 预计合并 2 条会话'}
      case 'codexPreview':
        if (r.undoOnly) return {locked:account(r.target).running,last:account(r.target).last}
        return {locked:account(r.target).running,rows:data.chats.filter(c=>c.account===r.source)
          .map(c=>({id:c.id,stamp:'demo',status:'新增'}))}
      case 'codexSync': return {done:Object.keys(r.selection).length,failed:[]}
      case 'projectPreview': {
        const source = r.source || r.members?.[0] || 'studio', target = r.target || r.members?.[1] || 'lab'
        const previewOnly = !!r.target && account(target).running
        const from = data.chats.filter(c=>c.account===source && !c.copied)
        const existing = data.chats.filter(c=>c.account===target)
        const groups = [...Object.values(data.workspaces),{id:'loose',name:'独立笔记',roots:['demo/Inbox'],unassigned:true}]
        const projects = groups.map(g=>{
          const members=from.filter(c=>(c.workspace||'loose')===g.id)
          const copy=members.filter(c=>!existing.some(x=>x.copied===c.id)).length
          const create=Number(account(target).kind==='codex' && !g.unassigned && copy>0 && !existing.some(c=>c.workspace===g.id))
          const sessions=r.source?members.filter(c=>!existing.some(x=>x.copied===c.id)).map(c=>({id:c.id,title:c.title,op:'copy'})):[]
          return {...g,threads:members.length,copy,create,attach:0,issues:[],sessions,targets:[target]}
        }).filter(g=>g.threads>0)
        const accounts = (r.members||[source,target]).map(account).map(({id,label,running,kind})=>
          ({id,label,kind,blocked:running && id===target?'运行中，只能预览':''}))
        plan={from,target,token:String(++run),previewOnly,projects}
        return {accounts,projects,previewOnly,token:plan.token,warnings:[],last:null}
      }
      case 'projectBegin':
        if (plan.token!==r.token || plan.previewOnly || account(plan.target).running) throw Error('目标仍在运行或预览已过期')
        plan.selection=plan.projects.filter(g=>r.selected.includes(g.id))
        if(r.sessions)plan.from=plan.from.filter(c=>r.sessions.includes(c.id))
        return {total:1}
      case 'projectStep': {
        if (plan.token!==r.token || !plan.selection || account(plan.target).running) throw Error('未确认同步')
        const reports=[]
        let done=0, extras=0
        for (const g of plan.selection) {
          let verified=0
          for (const c of plan.from.filter(c=>(c.workspace||'loose')===g.id)) {
            if (data.chats.some(x=>x.account===plan.target && x.copied===c.id)) continue
            const prefix=plan.target+'-'
            data.chats.push({...c,id:prefix+c.id,parent:c.parent&&prefix+c.parent,copied:c.id,account:plan.target})
            verified++
          }
          done+=verified
          extras+=g.create
          if (!g.unassigned&&account(plan.target).kind==='codex') reports.push({name:g.name,account:account(plan.target).label,desktop:true,
            ok:verified===g.copy,expected:g.copy,verified})
        }
        const claudeDone=account(plan.target).kind==='claude'?done:0
        plan=null
        return {done,extras,claudeDone,reports,errors:[]}
      }
      default: break // Never forward unimplemented controls to any application.
    }
    return {details}
  }
}

async function start() {
  const data=fixtures(), calls=[], reply=mock(data)
  const server=http.createServer(async (req,res)=>{
    const send=(status,type,text)=>res.writeHead(status,{'Content-Type':type+'; charset=utf-8',
      'Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'"}).end(text)
    if (req.headers.host!==host) return send(403,'text/plain','Host')
    if (req.method==='POST' && req.url==='/api') {
      if (req.headers.origin!==url) return send(403,'text/plain','Origin')
      try {
        let body=''
        for await (const chunk of req.setEncoding('utf8')) {
          body+=chunk
          if (body.length>1048576) return send(413,'text/plain','Size')
        }
        const request=JSON.parse(body)
        if (!['state','ping'].includes(request.op)) calls.push(request)
        return send(200,'application/json',JSON.stringify(reply(request)))
      } catch (e) {return send(400,'application/json',JSON.stringify({error:e.message}))}
    }
    const name=req.url.split('?')[0].slice(1)||'index.html'
    const type=mime[path.extname(name).slice(1)]
    if(req.method!=='GET'||!type||!/^[a-z0-9_.-]+$/i.test(name)) return send(404,'text/plain','Missing')
    fs.readFile(path.join(root,'ui',name),(error,body)=>{
      if(error) return send(404,'text/plain','Missing')
      if(name==='index.html') body=body.toString().replace('<title>','<title>模拟预览 · ')
      send(200,type,body)
    })
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  const host='127.0.0.1:'+server.address().port, url='http://'+host
  return {server,url,data,calls}
}

module.exports={start}
if(require.main===module) start().then(({url})=>console.log('Relay 模拟预览  '+url+'  ·  Ctrl+C 退出'))
