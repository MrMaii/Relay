import {primeField,closePlate} from "./registration.js"
// This is the first module in the document. The request starts before the
// graphics engine is evaluated. Never send a second request on replay.
// The skip button is usable as soon as this small module arrives, even
// while the renderer is still being fetched. motion.js takes over on import.
const early=new AbortController()
export function endEarlySkip(){early.abort()}
function skipEarly(event){
  const body=document.body
  if(!body?.classList.contains('starting'))return
  if(event.type==='keydown'&&!['Escape','Enter',' '].includes(event.key))return
  body.classList.remove('starting')
  closePlate()
  event.preventDefault();event.stopImmediatePropagation()
  endEarlySkip()
}
document.getElementById('intro')?.addEventListener('click',skipEarly,{signal:early.signal})
document.addEventListener('keydown',skipEarly,{signal:early.signal})
if(location.hash.length>1){
  sessionStorage.relay=location.hash.slice(1)
  history.replaceState(null,'',location.pathname)
}
export const post=body=>fetch('/api',{method:'POST',headers:{
  'Content-Type':'application/json','X-Relay':sessionStorage.relay||''
},body:JSON.stringify(body)})
export async function readState(res){
  const data=await res.json()
  if(!res.ok)throw Error(data.error||'本地服务连接失败')
  return data
}
const milestones={
  connect:[.04,'连接本地服务'],accounts:[.1,'读取账号'],claude:[.19,'读取 Claude 会话'],
  codex:[.38,'读取 Codex 会话'],projects:[.71,'整理项目'],memory:[.8,'整理记忆库'],
  workspace:[.91,'加载工作区'],ready:[1,'索引就绪']
}
export const index={value:0,label:'连接本地服务'}
function status({stage,done,total}){
  if(!Object.hasOwn(milestones,stage))return
  const [v,label]=milestones[stage]
  index.value=v+(stage==='codex'&&total ? .33*done/total : 0)
  index.label=label+(stage==='codex'&&total?'  '+(done+1)+' / '+total:'')
  const el=document.getElementById('indexState')
  if(el)el.textContent=index.label
  const early=document.querySelector('#intro:not(.ready) #startGauge')
  if(early){
    const percent=Math.floor(index.value*25)
    early.setAttribute('aria-valuenow',percent)
    early.style.setProperty('--indexed',percent+'%')
    document.getElementById('bootValue').textContent=String(percent)
  }
  const loading=document.querySelector('#main .bootStatus')
  if(loading)loading.textContent=index.label+'…'
}
let announce
export const firstAccounts=new Promise(done=>{announce=done})
async function load(){
  const res=await post({op:'state',startup:true})
  if(!res.ok||!res.headers.get('Content-Type')?.includes('application/x-ndjson'))return readState(res)
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
  let data=''
  for(;;){
    const chunk=await reader.read()
    if(chunk.done)throw Error('读取工作区时连接中断')
    data+=chunk.value
    let at
    while((at=data.indexOf('\n'))>=0){
      const line=data.slice(0,at)
      data=data.slice(at+1)
      if(!line)continue
      const packet=JSON.parse(line)
      if(packet.error)throw Error(packet.error)
      if(packet.shell)announce(packet.shell)
      if(packet.state)return packet.state
      status(packet)
    }
  }
}
export const initial=load().then(data=>{status({stage:'ready'});return data},err=>err).finally(()=>announce(null))


primeField()
